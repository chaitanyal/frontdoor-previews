#!/usr/bin/env python3
"""Validate practice.json files used by the static preview build."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any
import re

THEMES_PATH = Path("shared/themes.json")
SUPPORTED_MEDICAL_SPECIALTIES = {
    "https://schema.org/PrimaryCare",
    "https://schema.org/Psychiatric",
    "https://schema.org/Pulmonary",
}


class ValidationError(Exception):
    pass


def fail(message: str) -> None:
    raise ValidationError(message)


def require_mapping(value: Any, path: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        fail(f"{path} must be an object")
    return value


def require_list(value: Any, path: str) -> list[Any]:
    if not isinstance(value, list):
        fail(f"{path} must be an array")
    return value


def require_string(value: Any, path: str) -> str:
    if not isinstance(value, str) or not value.strip():
        fail(f"{path} must be a non-empty string")
    return value


def require_key(mapping: dict[str, Any], key: str, path: str) -> Any:
    if key not in mapping:
        fail(f"{path}.{key} is required")
    return mapping[key]


def require_string_key(mapping: dict[str, Any], key: str, path: str) -> str:
    return require_string(require_key(mapping, key, path), f"{path}.{key}")


def validate_asset_path(value: Any, path: str) -> None:
    asset_path = require_string(value, path)
    if asset_path.startswith("/"):
        fail(f"{path} must be relative, not root-relative: {asset_path}")


def validate_string_list(value: Any, path: str, *, min_items: int = 0) -> None:
    items = require_list(value, path)
    if len(items) < min_items:
        fail(f"{path} must contain at least {min_items} item(s)")
    for index, item in enumerate(items):
        require_string(item, f"{path}[{index}]")


def validate_postal_address(value: Any, path: str) -> None:
    address = require_mapping(value, path)
    for key in ["addressLocality", "addressRegion", "addressCountry"]:
        require_string_key(address, key, path)
    for key in ["streetAddress", "postalCode"]:
        if key in address:
            require_string(address[key], f"{path}.{key}")


def validate_geo_coordinates(value: Any, path: str) -> None:
    geo = require_mapping(value, path)
    for key, minimum, maximum in [
        ("latitude", -90, 90),
        ("longitude", -180, 180),
    ]:
        coordinate = require_key(geo, key, path)
        if isinstance(coordinate, bool) or not isinstance(coordinate, (int, float)):
            fail(f"{path}.{key} must be a number")
        if not minimum <= coordinate <= maximum:
            fail(f"{path}.{key} must be between {minimum} and {maximum}")


def validate_service_area(value: Any, path: str, address: Any) -> None:
    service_area = require_mapping(value, path)
    require_string_key(service_area, "regionLabel", path)
    communities = require_list(require_key(service_area, "communities", path), f"{path}.communities")
    if not 1 <= len(communities) <= 6:
        fail(f"{path}.communities must contain between 1 and 6 communities")

    office_city = ""
    if isinstance(address, dict) and isinstance(address.get("addressLocality"), str):
        office_city = address["addressLocality"].strip().casefold()

    seen: set[tuple[str, str]] = set()
    for index, value in enumerate(communities):
        community_path = f"{path}.communities[{index}]"
        community = require_mapping(value, community_path)
        name = require_string_key(community, "name", community_path).strip()
        region = require_string_key(community, "region", community_path).strip()
        key = (name.casefold(), region.casefold())
        if key in seen:
            fail(f"{community_path} duplicates another service-area community")
        if office_city and name.casefold() == office_city:
            fail(f"{community_path}.name must not repeat the primary office city")
        seen.add(key)


def validate_medical_specialty(value: Any, path: str) -> None:
    specialties = value if isinstance(value, list) else [value]
    if not specialties:
        fail(f"{path} must contain at least one Schema.org specialty URL")
    for index, specialty_value in enumerate(specialties):
        specialty_path = f"{path}[{index}]" if isinstance(value, list) else path
        specialty = require_https_url(specialty_value, specialty_path)
        if specialty not in SUPPORTED_MEDICAL_SPECIALTIES:
            fail(
                f"{specialty_path} must be a supported Schema.org medical specialty URL"
            )


def validate_labeled_string_list(value: Any, path: str, *, min_items: int = 0) -> None:
    items = require_list(value, path)
    if len(items) < min_items:
        fail(f"{path} must contain at least {min_items} item(s)")
    for index, item in enumerate(items):
        pair = require_list(item, f"{path}[{index}]")
        if len(pair) != 2:
            fail(f"{path}[{index}] must contain exactly 2 strings")
        require_string(pair[0], f"{path}[{index}][0]")
        require_string(pair[1], f"{path}[{index}][1]")


def require_http_url(value: Any, path: str) -> str:
    url = require_string(value, path)
    if not url.startswith(("http://", "https://")):
        fail(f"{path} must be an http(s) URL")
    return url


def require_https_url(value: Any, path: str) -> str:
    url = require_string(value, path)
    if not url.startswith("https://"):
        fail(f"{path} must be an HTTPS URL starting with https://")
    return url


def validate_resource_url(value: Any, path: str) -> None:
    url = require_string(value, path)
    if url.startswith(("http://", "https://")):
        return
    validate_asset_path(url, path)


def validate_resource(value: Any, path: str) -> None:
    resource = require_mapping(value, path)
    require_string_key(resource, "title", path)
    validate_resource_url(require_key(resource, "url", path), f"{path}.url")


def validate_resource_groups(config: dict[str, Any]) -> None:
    if "resourceGroups" in config:
        groups = require_list(config["resourceGroups"], "resourceGroups")
        for group_index, group_value in enumerate(groups):
            group_path = f"resourceGroups[{group_index}]"
            group = require_mapping(group_value, group_path)
            require_string_key(group, "title", group_path)
            resources = require_list(require_key(group, "resources", group_path), f"{group_path}.resources")
            for resource_index, resource_value in enumerate(resources):
                validate_resource(resource_value, f"{group_path}.resources[{resource_index}]")

    if "resources" in config:
        resources = require_list(config["resources"], "resources")
        for resource_index, resource_value in enumerate(resources):
            validate_resource(resource_value, f"resources[{resource_index}]")


def validate_privacy_policy(value: Any) -> None:
    policy = require_mapping(value, "privacyPolicy")
    for key in ["heading", "summary"]:
        require_string_key(policy, key, "privacyPolicy")
    sections = require_list(require_key(policy, "sections", "privacyPolicy"), "privacyPolicy.sections")
    for index, value in enumerate(sections):
        path = f"privacyPolicy.sections[{index}]"
        section = require_mapping(value, path)
        require_string_key(section, "heading", path)
        validate_string_list(require_key(section, "paragraphs", path), f"{path}.paragraphs", min_items=1)
    resources = require_list(require_key(policy, "resources", "privacyPolicy"), "privacyPolicy.resources")
    for index, resource in enumerate(resources):
        validate_resource(resource, f"privacyPolicy.resources[{index}]")


def validate_treatments(config: dict[str, Any]) -> None:
    if "treatmentSection" in config:
        section = require_mapping(config["treatmentSection"], "treatmentSection")
        for key in ["heading", "summary"]:
            require_string_key(section, key, "treatmentSection")

    treatments = require_list(config.get("treatments", []), "treatments")
    slugs: set[str] = set()
    for index, value in enumerate(treatments):
        path = f"treatments[{index}]"
        treatment = require_mapping(value, path)
        for key in ["slug", "name", "title", "summary"]:
            require_string_key(treatment, key, path)
        slug = treatment["slug"]
        if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", slug):
            fail(f"{path}.slug must be lowercase words or numbers separated by hyphens")
        if slug in slugs:
            fail(f"{path}.slug duplicates another treatment: {slug}")
        slugs.add(slug)
        if "certification" in treatment:
            certification_path = f"{path}.certification"
            certification = require_mapping(treatment["certification"], certification_path)
            for key in ["label", "summary", "linkLabel"]:
                require_string_key(certification, key, certification_path)
            require_https_url(require_key(certification, "url", certification_path), f"{certification_path}.url")
        seo = require_mapping(require_key(treatment, "seo", path), f"{path}.seo")
        for key in ["title", "description"]:
            require_string_key(seo, key, f"{path}.seo")
        cta = require_mapping(require_key(treatment, "cta", path), f"{path}.cta")
        for key in ["heading", "summary", "label"]:
            require_string_key(cta, key, f"{path}.cta")
        sections = require_list(require_key(treatment, "sections", path), f"{path}.sections")
        if not sections:
            fail(f"{path}.sections must contain at least one section")
        for section_index, section_value in enumerate(sections):
            section_path = f"{path}.sections[{section_index}]"
            section = require_mapping(section_value, section_path)
            require_string_key(section, "heading", section_path)
            for key in ["paragraphs", "bullets"]:
                if key in section:
                    validate_string_list(section[key], f"{section_path}.{key}")
            if not section.get("paragraphs") and not section.get("bullets"):
                fail(f"{section_path} must contain paragraphs or bullets")
        if "resources" in treatment:
            resources = require_list(treatment["resources"], f"{path}.resources")
            for resource_index, resource in enumerate(resources):
                resource_path = f"{path}.resources[{resource_index}]"
                validate_resource(resource, resource_path)
                url = resource["url"]
                if not url.startswith(("https://", "./")):
                    fail(f"{resource_path}.url must be an HTTPS URL or start with ./")


def validate_care_guidance(config: dict[str, Any]) -> None:
    if "careGuidance" not in config:
        return
    guidance = require_mapping(config["careGuidance"], "careGuidance")
    supported = {"contentKeys", "concernIds", "heading", "introduction", "navLabel", "replaceConditions", "practiceHelp"}
    if set(guidance) - supported:
        fail("careGuidance contains unsupported fields")
    content_path = Path(__file__).resolve().parents[1] / "shared/content/care-guidance.json"
    try:
        catalog = json.loads(content_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        fail(f"Unable to read shared care guidance: {error}")
    require_mapping(catalog, "care guidance catalog")
    keys = require_key(guidance, "contentKeys", "careGuidance")
    validate_string_list(keys, "careGuidance.contentKeys", min_items=1)
    if len(keys) != len(set(keys)) or any(key not in catalog for key in keys):
        fail("careGuidance.contentKeys must select unique existing content keys")
    concerns: set[str] = set()
    for key in keys:
        entry_path = f"care guidance catalog.{key}"
        entry = require_mapping(catalog[key], entry_path)
        for field in ["heading", "introduction", "reviewedOn"]:
            require_string_key(entry, field, entry_path)
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", entry["reviewedOn"]):
            fail(f"{entry_path}.reviewedOn must use YYYY-MM-DD")
        items = require_list(require_key(entry, "concerns", entry_path), f"{entry_path}.concerns")
        if len(items) < 4:
            fail(f"{entry_path}.concerns must contain at least 4 concerns")
        ids: set[str] = set()
        for index, item in enumerate(items):
            item_path = f"{entry_path}.concerns[{index}]"
            require_mapping(item, item_path)
            for field in ["id", "title"]:
                require_string_key(item, field, item_path)
            if "description" in item:
                require_string_key(item, "description", item_path)
            if item["id"] in ids:
                fail(f"{item_path}.id duplicates another concern")
            ids.add(item["id"])
        if len(items) > 6 or "defaultConcernIds" in entry:
            defaults = require_key(entry, "defaultConcernIds", entry_path)
            validate_string_list(defaults, f"{entry_path}.defaultConcernIds", min_items=4)
            if len(defaults) > 6 or len(defaults) != len(set(defaults)) or any(item not in ids for item in defaults):
                fail(f"{entry_path}.defaultConcernIds must select 4 to 6 unique existing concerns")
        concerns.update(ids)
        sources = require_list(require_key(entry, "sources", entry_path), f"{entry_path}.sources")
        if not sources:
            fail(f"{entry_path}.sources must contain at least one source")
        for index, source in enumerate(sources):
            source_path = f"{entry_path}.sources[{index}]"
            require_mapping(source, source_path)
            for field in ["title", "supports"]:
                require_string_key(source, field, source_path)
            require_https_url(require_key(source, "url", source_path), f"{source_path}.url")
    for field in ["heading", "introduction", "navLabel"]:
        if field in guidance:
            require_string(guidance[field], f"careGuidance.{field}")
    if len(keys) > 1:
        for field in ["heading", "introduction", "concernIds"]:
            require_key(guidance, field, "careGuidance")
    if "concernIds" in guidance:
        selected = guidance["concernIds"]
        validate_string_list(selected, "careGuidance.concernIds", min_items=4)
        if len(selected) > 6 or len(selected) != len(set(selected)) or any(item not in concerns for item in selected):
            fail("careGuidance.concernIds must select 4 to 6 unique concerns from the selected content")
    if "replaceConditions" in guidance and not isinstance(guidance["replaceConditions"], bool):
        fail("careGuidance.replaceConditions must be a boolean")
    if "practiceHelp" not in guidance:
        return
    help_copy = require_mapping(require_key(guidance, "practiceHelp", "careGuidance"), "careGuidance.practiceHelp")
    if set(help_copy) - {"heading", "summary", "treatmentSlugs"}:
        fail("careGuidance.practiceHelp contains unsupported fields")
    for field in ["heading", "summary"]:
        require_string_key(help_copy, field, "careGuidance.practiceHelp")
    if "treatmentSlugs" in help_copy:
        slugs = help_copy["treatmentSlugs"]
        validate_string_list(slugs, "careGuidance.practiceHelp.treatmentSlugs", min_items=1)
        existing = {item["slug"] for item in config.get("treatments", [])}
        if len(slugs) != len(set(slugs)) or any(slug not in existing for slug in slugs):
            fail("careGuidance.practiceHelp.treatmentSlugs must select unique existing treatments")


def validate_google_review_summary(value: Any, path: str) -> None:
    summary = require_mapping(value, path)
    for retired_key in ["rating", "reviewCount"]:
        if retired_key in summary:
            fail(
                f"{path}.{retired_key} is not supported; "
                "Google rating data must be retrieved dynamically"
            )

    place_id = require_string_key(summary, "placeId", path)
    if not re.fullmatch(r"[A-Za-z0-9_-]+", place_id):
        fail(f"{path}.placeId contains unsupported characters")

    require_https_url(
        require_key(summary, "url", path),
        f"{path}.url",
    )


def validate_financial_policy(value: Any) -> None:
    policy = require_mapping(value, "financialPolicy")
    payment_model = require_string_key(policy, "paymentModel", "financialPolicy")
    if payment_model not in {"insurance", "out_of_network", "cash_only", "hybrid", "mixed"}:
        fail("financialPolicy.paymentModel must be one of insurance, out_of_network, cash_only, hybrid, mixed")
    pricing_display = require_string_key(policy, "pricingDisplay", "financialPolicy")
    if pricing_display not in {"hidden", "contact_for_rates", "listed", "published"}:
        fail("financialPolicy.pricingDisplay must be one of hidden, contact_for_rates, listed, published")
    if "summary" in policy:
        require_string(policy["summary"], "financialPolicy.summary")

    if "insurancePlans" in policy:
        plans = require_list(policy["insurancePlans"], "financialPolicy.insurancePlans")
        for index, plan_value in enumerate(plans):
            if isinstance(plan_value, str):
                require_string(plan_value, f"financialPolicy.insurancePlans[{index}]")
                continue
            plan = require_mapping(plan_value, f"financialPolicy.insurancePlans[{index}]")
            require_string_key(plan, "name", f"financialPolicy.insurancePlans[{index}]")
            if "logo" in plan:
                validate_asset_path(plan["logo"], f"financialPolicy.insurancePlans[{index}].logo")
    if "paymentMethods" in policy:
        validate_string_list(policy["paymentMethods"], "financialPolicy.paymentMethods")
    if "superbillAvailable" in policy and not isinstance(policy["superbillAvailable"], bool):
        fail("financialPolicy.superbillAvailable must be a boolean")
    if "contactForRatesMessage" in policy:
        require_string(policy["contactForRatesMessage"], "financialPolicy.contactForRatesMessage")
    if "rates" in policy:
        rates = require_list(policy["rates"], "financialPolicy.rates")
        for index, rate_value in enumerate(rates):
            rate = require_mapping(rate_value, f"financialPolicy.rates[{index}]")
            require_string_key(rate, "name", f"financialPolicy.rates[{index}]")
            if "durationMinutes" in rate and not isinstance(rate["durationMinutes"], int):
                fail(f"financialPolicy.rates[{index}].durationMinutes must be an integer")
            if "price" not in rate or not isinstance(rate["price"], (int, float)):
                fail(f"financialPolicy.rates[{index}].price must be a number")
    if "fees" in policy:
        fees = require_list(policy["fees"], "financialPolicy.fees")
        for index, fee_value in enumerate(fees):
            fee = require_mapping(fee_value, f"financialPolicy.fees[{index}]")
            require_string_key(fee, "label", f"financialPolicy.fees[{index}]")
            require_string_key(fee, "amount", f"financialPolicy.fees[{index}]")
            if "duration" in fee:
                require_string(fee["duration"], f"financialPolicy.fees[{index}].duration")
            if "description" in fee:
                require_string(fee["description"], f"financialPolicy.fees[{index}].description")


def validate_provider_contact_override(value: Any, path: str) -> None:
    contact = require_mapping(value, path)
    if not any(key in contact for key in ["phone", "phoneHref", "email", "addressLines", "address"]):
        fail(f"{path} must include at least one contact field")
    if "phone" in contact:
        require_string_key(contact, "phone", path)
    if "phoneHref" in contact:
        require_string_key(contact, "phoneHref", path)
    if ("phone" in contact) != ("phoneHref" in contact):
        fail(f"{path}.phone and {path}.phoneHref must be provided together")
    if "email" in contact:
        require_string_key(contact, "email", path)
    if "addressLines" in contact:
        validate_string_list(contact["addressLines"], f"{path}.addressLines", min_items=1)
    if "address" in contact:
        validate_postal_address(contact["address"], f"{path}.address")


def valid_theme_names() -> set[str]:
    try:
        themes = json.loads(THEMES_PATH.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError) as error:
        fail(f"Unable to read {THEMES_PATH}: {error}")
    if not isinstance(themes, dict) or not themes:
        fail(f"{THEMES_PATH} must contain at least one theme")
    return set(themes)


def validate_practice_config(config: dict[str, Any], source: Path) -> None:
    if "fictionalDemo" in config:
        if not isinstance(config["fictionalDemo"], bool):
            fail("fictionalDemo must be a boolean")
        if config["fictionalDemo"] and config.get("seo", {}).get("allowIndexing") is not False:
            fail("Fictional demos must set seo.allowIndexing to false")
    theme = require_string_key(config, "theme", "root")
    themes = valid_theme_names()
    if theme not in themes:
        fail(f"root.theme must be one of {', '.join(sorted(themes))}")

    seo = require_mapping(require_key(config, "seo", "root"), "seo")
    require_string_key(seo, "title", "seo")
    require_string_key(seo, "description", "seo")
    if "siteUrl" not in seo:
        fail("Missing required field: seo.siteUrl")
    require_https_url(seo["siteUrl"], "seo.siteUrl")
    if "allowIndexing" in seo and not isinstance(seo["allowIndexing"], bool):
        fail("seo.allowIndexing must be a boolean")
    if "ogImage" in seo:
        validate_asset_path(seo["ogImage"], "seo.ogImage")
    if "ogImageAlt" in seo:
        require_string(seo["ogImageAlt"], "seo.ogImageAlt")
    if "defaultOgImage" in seo:
        fail("seo.defaultOgImage is no longer supported; use seo.ogImage")
    if "locale" in seo:
        require_string(seo["locale"], "seo.locale")

    practice = require_mapping(require_key(config, "practice", "root"), "practice")
    for key in ["slug", "name", "tagline", "locationLabel", "phone", "phoneHref"]:
        require_string_key(practice, key, "practice")
    if "email" not in practice or not isinstance(practice["email"], str):
        fail("practice.email is required and must be a string; use an empty string when unknown")
    if not re.fullmatch(r"[a-z0-9-]+", practice["slug"]):
        fail("practice.slug must contain only lowercase letters, numbers, and hyphens")
    validate_string_list(require_key(practice, "addressLines", "practice"), "practice.addressLines", min_items=1)
    validate_postal_address(require_key(practice, "address", "practice"), "practice.address")
    if "geo" in practice:
        validate_geo_coordinates(practice["geo"], "practice.geo")
    if "serviceArea" in practice:
        validate_service_area(practice["serviceArea"], "practice.serviceArea", practice.get("address"))
    if "medicalSpecialty" in practice:
        validate_medical_specialty(practice["medicalSpecialty"], "practice.medicalSpecialty")
    if "acceptsNewPatients" in practice and not isinstance(practice["acceptsNewPatients"], bool):
        fail("practice.acceptsNewPatients must be a boolean")
    require_string_key(practice, "emergencyNotice", "practice")
    if "defaultAppointmentUrl" in practice:
        require_http_url(practice["defaultAppointmentUrl"], "practice.defaultAppointmentUrl")
    if "patientPortalUrl" in practice:
        require_http_url(practice["patientPortalUrl"], "practice.patientPortalUrl")
    if (
        "disableExternalActionLinksInPreview" in practice
        and not isinstance(practice["disableExternalActionLinksInPreview"], bool)
    ):
        fail("practice.disableExternalActionLinksInPreview must be a boolean")

    hero = require_mapping(require_key(config, "hero", "root"), "hero")
    for key in ["image", "imageAlt", "title", "copy", "primaryCta", "secondaryCta"]:
        require_string_key(hero, key, "hero")
    validate_asset_path(hero["image"], "hero.image")
    if "imageVariants" in hero:
        variants = require_list(hero["imageVariants"], "hero.imageVariants")
        widths = set()
        for index, item in enumerate(variants):
            item_path = f"hero.imageVariants[{index}]"
            variant = require_mapping(item, item_path)
            validate_asset_path(require_key(variant, "image", item_path), f"{item_path}.image")
            width = variant.get("width")
            if type(width) is not int or width <= 0 or width in widths:
                fail(f"{item_path}.width must be a unique positive integer")
            widths.add(width)

    if "appointmentSection" in config:
        appointment_section = require_mapping(config["appointmentSection"], "appointmentSection")
        require_string_key(appointment_section, "heading", "appointmentSection")
        require_string_key(appointment_section, "summary", "appointmentSection")
        if "presentation" in appointment_section:
            if appointment_section["presentation"] not in ("compact", "standard"):
                fail("appointmentSection.presentation must be compact or standard")
        if "primaryCtaLabel" in appointment_section:
            require_string_key(appointment_section, "primaryCtaLabel", "appointmentSection")
        if "telehealth" in appointment_section:
            telehealth = require_mapping(appointment_section["telehealth"], "appointmentSection.telehealth")
            for key in ["heading", "summary", "label"]:
                require_string_key(telehealth, key, "appointmentSection.telehealth")
            require_https_url(require_key(telehealth, "url", "appointmentSection.telehealth"), "appointmentSection.telehealth.url")

    providers = require_list(require_key(config, "providers", "root"), "providers")
    if "providerDirectory" in config and not isinstance(config["providerDirectory"], bool):
        fail("providerDirectory must be a boolean")
    if "featuredProviderSlugs" in config.get("home", {}):
        selected = config["home"]["featuredProviderSlugs"]
        validate_string_list(selected, "home.featuredProviderSlugs", min_items=1)
        if len(selected) != len(set(selected)):
            fail("home.featuredProviderSlugs must not contain duplicates")
        slugs = {provider.get("slug") for provider in providers if isinstance(provider, dict)}
        if any(slug not in slugs for slug in selected):
            fail("home.featuredProviderSlugs must reference existing providers")
        if not config.get("providerDirectory", len(providers) >= 5):
            fail("home.featuredProviderSlugs requires an enabled provider directory")
    for index, provider_value in enumerate(providers):
        provider = require_mapping(provider_value, f"providers[{index}]")
        provider_path = f"providers[{index}]"
        for key in ["slug", "name", "image", "imageAlt", "tagline"]:
            require_string_key(provider, key, provider_path)
        validate_asset_path(provider["image"], f"{provider_path}.image")
        if "imagePosition" in provider:
            position = require_mapping(provider["imagePosition"], f"{provider_path}.imagePosition")
            for axis in ["x", "y"]:
                coordinate = require_key(position, axis, f"{provider_path}.imagePosition")
                if isinstance(coordinate, bool) or not isinstance(coordinate, (int, float)) or not 0 <= coordinate <= 100:
                    fail(f"{provider_path}.imagePosition.{axis} must be a percentage between 0 and 100")
        if "bioParagraphs" in provider:
            validate_string_list(provider["bioParagraphs"], f"{provider_path}.bioParagraphs", min_items=1)
        if "bioLinks" in provider:
            bio_links = require_list(provider["bioLinks"], f"{provider_path}.bioLinks")
            bio_text = "\n".join(provider.get("bioParagraphs", []))
            for link_index, link_value in enumerate(bio_links):
                link_path = f"{provider_path}.bioLinks[{link_index}]"
                link = require_mapping(link_value, link_path)
                link_text = require_string_key(link, "text", link_path)
                require_https_url(require_key(link, "url", link_path), f"{link_path}.url")
                if link_text not in bio_text:
                    fail(f"{link_path}.text must appear in {provider_path}.bioParagraphs")
        if "bio" in provider:
            require_string(provider["bio"], f"{provider_path}.bio")
        if "bioParagraphs" not in provider and "bio" not in provider:
            fail(f"{provider_path} must include bioParagraphs or bio")
        if "aboutHeading" in provider:
            require_string(provider["aboutHeading"], f"{provider_path}.aboutHeading")
        for key in ["credentials", "specialty", "heroTitle"]:
            if key in provider:
                require_string(provider[key], f"{provider_path}.{key}")
        for key in [
            "conditions",
            "specialties",
            "services",
            "certifications",
            "heroTrustItems",
            "hospitalAffiliations",
            "Hospital Affiliations",
            "affiliations",
            "academicAppointments",
            "awards",
        ]:
            if key in provider:
                validate_string_list(provider[key], f"{provider_path}.{key}")
        if "education" in provider:
            education = require_mapping(provider["education"], f"{provider_path}.education")
            for key, education_value in education.items():
                education_path = f"{provider_path}.education.{key}"
                if isinstance(education_value, list):
                    validate_string_list(education_value, education_path, min_items=1)
                else:
                    require_string(education_value, education_path)
        if "whatToExpect" in provider:
            validate_string_list(provider["whatToExpect"], f"{provider_path}.whatToExpect", min_items=1)
        if "medicalSpecialty" in provider:
            validate_medical_specialty(provider["medicalSpecialty"], f"{provider_path}.medicalSpecialty")
        if "acceptsNewPatients" in provider and not isinstance(provider["acceptsNewPatients"], bool):
            fail(f"{provider_path}.acceptsNewPatients must be a boolean")
        if "sameAs" in provider:
            same_as = require_list(provider["sameAs"], f"{provider_path}.sameAs")
            for same_as_index, same_as_value in enumerate(same_as):
                require_https_url(
                    same_as_value,
                    f"{provider_path}.sameAs[{same_as_index}]",
                )
        if "seo" in provider:
            provider_seo = require_mapping(provider["seo"], f"{provider_path}.seo")
            for key in ["title", "description", "ogImageAlt"]:
                if key in provider_seo:
                    require_string(provider_seo[key], f"{provider_path}.seo.{key}")
            if "ogImage" in provider_seo:
                validate_asset_path(provider_seo["ogImage"], f"{provider_path}.seo.ogImage")
        if seo.get("allowIndexing") is True:
            provider_seo = require_mapping(
                require_key(provider, "seo", provider_path),
                f"{provider_path}.seo",
            )
            require_string_key(provider_seo, "title", f"{provider_path}.seo")
        if "appointmentUrl" in provider:
            require_http_url(provider["appointmentUrl"], f"{provider_path}.appointmentUrl")
        if "contactOverride" in provider:
            validate_provider_contact_override(provider["contactOverride"], f"{provider_path}.contactOverride")
        if "telehealthOverride" in provider and not isinstance(provider["telehealthOverride"], bool):
            fail(f"{provider_path}.telehealthOverride must be a boolean")

    validate_string_list(require_key(config, "conditions", "root"), "conditions", min_items=1)
    require_string_key(config, "conditionsIntro", "root")
    if "careOptions" in config:
        care_options = require_mapping(config["careOptions"], "careOptions")
        for key in ["heading", "summary"]:
            require_string_key(care_options, key, "careOptions")
        items = require_list(require_key(care_options, "items", "careOptions"), "careOptions.items")
        if not items:
            fail("careOptions.items must contain at least one service")
        for index, item in enumerate(items):
            item_path = f"careOptions.items[{index}]"
            require_mapping(item, item_path)
            for key in ["heading", "summary"]:
                require_string_key(item, key, item_path)
    validate_treatments(config)
    validate_care_guidance(config)

    if "financialPolicy" in config:
        validate_financial_policy(config["financialPolicy"])

    validate_resource_groups(config)
    if "privacyPolicy" in config:
        validate_privacy_policy(config["privacyPolicy"])

    insurance = require_mapping(require_key(config, "insurance", "root"), "insurance")
    if "enabled" not in insurance or not isinstance(insurance["enabled"], bool):
        fail("insurance.enabled must be a boolean")
    if insurance["enabled"]:
        for key in ["section_label", "headline", "summary"]:
            require_string_key(insurance, key, "insurance")
        if "disclaimer" in insurance:
            require_string_key(insurance, "disclaimer", "insurance")
        validate_string_list(require_key(insurance, "coverage_types", "insurance"), "insurance.coverage_types", min_items=1)
        if "carrier_sentence" in insurance:
            require_string_key(insurance, "carrier_sentence", "insurance")
        verification = require_mapping(require_key(insurance, "verification", "insurance"), "insurance.verification")
        if "enabled" not in verification or not isinstance(verification["enabled"], bool):
            fail("insurance.verification.enabled must be a boolean")
        if verification["enabled"]:
            require_string_key(verification, "description", "insurance.verification")

    faqs = require_list(require_key(config, "faqs", "root"), "faqs")
    for index, faq_value in enumerate(faqs):
        faq = require_mapping(faq_value, f"faqs[{index}]")
        require_string_key(faq, "question", f"faqs[{index}]")
        require_string_key(faq, "answer", f"faqs[{index}]")

    location = require_mapping(require_key(config, "location", "root"), "location")
    for key in ["title", "officeImage", "officeImageAlt", "directionsHref", "timeZone"]:
        require_string_key(location, key, "location")
    validate_asset_path(location["officeImage"], "location.officeImage")
    validate_labeled_string_list(require_key(location, "hours", "location"), "location.hours", min_items=1)
    if "googleReviewSummary" in location:
        validate_google_review_summary(location["googleReviewSummary"], "location.googleReviewSummary")

    footer = require_mapping(config.get("footer", {}), "footer")
    if "frontdoorCredit" in footer and not isinstance(footer["frontdoorCredit"], bool):
        fail("footer.frontdoorCredit must be a boolean")


def validate_file(path: Path) -> list[str]:
    try:
        config = json.loads(path.read_text(encoding="utf-8"))
        require_mapping(config, "root")
        validate_practice_config(config, path)
    except (json.JSONDecodeError, OSError, ValidationError) as error:
        return [f"{path}: {error}"]
    return []


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate practice.json files for required preview fields.")
    parser.add_argument("paths", nargs="+", type=Path, help="practice.json file(s) to validate")
    args = parser.parse_args()

    errors: list[str] = []
    for path in args.paths:
        errors.extend(validate_file(path))

    if errors:
        print("practice.json validation failed:", file=sys.stderr)
        for error in errors:
            print(f"- {error}", file=sys.stderr)
        return 1

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
