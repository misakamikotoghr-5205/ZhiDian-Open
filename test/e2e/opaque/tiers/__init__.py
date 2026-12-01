"""Import all 4 tiers of opaque-box E2E tests to populate REGISTRY."""
from __future__ import annotations


def load_all_tiers() -> None:
    from . import (  # noqa: F401
        tier1_f01_f05,
        tier1_f06_f10,
        tier1_v1_ux,
        tier2_f01_f05,
        tier2_f06_f10,
        tier2_v1_ux,
        tier3_pairwise,
        tier3_v1_ux,
        tier4_scenarios,
        tier4_v1_ux,
    )
