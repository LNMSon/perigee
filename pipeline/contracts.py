"""Validate the same generated wire schema used by the browser. No network refs."""

from functools import lru_cache
import math
from jsonschema import Draft7Validator, validators
from .config import ROOT, load

# JSON numbers must be finite in both runtimes (AJV strictNumbers).
NumberValidator = validators.extend(
    Draft7Validator,
    type_checker=Draft7Validator.TYPE_CHECKER.redefine(
        "number", lambda checker, n: type(n) in (int, float) and math.isfinite(n)
    ),
)


@lru_cache(maxsize=1)
def contracts():
    spec = load(ROOT / "frontend/src/types/contract.json")
    return {
        name: NumberValidator(schema)
        for name, schema in {
            "manifest.json": spec["Manifest"],
            **spec["BundleFiles"]["properties"],
        }.items()
    }


def validate(name, payload):
    error = next(contracts()[name].iter_errors(payload), None)
    if error is not None:
        raise ValueError(f"{name} at {error.json_path}: violates {error.validator}")
