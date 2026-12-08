from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path


S3_STORAGE_PRICES_US_EAST_1 = {
    "STANDARD": 0.023,
    "STANDARD_IA": 0.0125,
    "ONEZONE_IA": 0.01,
    "GLACIER_IR": 0.004,
}


@dataclass(frozen=True)
class S3StorageEstimate:
    path: Path | None
    bytes_total: int
    gib_total: float
    gb_total: float
    storage_class: str
    price_per_gb_month_usd: float
    monthly_cost_usd: float
    annual_cost_usd: float


def path_size_bytes(path: Path) -> int:
    path = path.resolve()
    if not path.exists():
        return 0
    if path.is_file():
        return path.stat().st_size

    total = 0
    for child in path.rglob("*"):
        if child.is_file():
            total += child.stat().st_size
    return total


def estimate_s3_storage_cost(
    bytes_total: int,
    *,
    storage_class: str = "STANDARD",
    price_table: dict[str, float] | None = None,
) -> S3StorageEstimate:
    price_table = price_table or S3_STORAGE_PRICES_US_EAST_1
    if storage_class not in price_table:
        available = ", ".join(sorted(price_table))
        raise ValueError(f"Unknown storage class {storage_class!r}. Available values: {available}")

    gb_total = bytes_total / 1_000_000_000
    gib_total = bytes_total / (1024 ** 3)
    price_per_gb_month_usd = price_table[storage_class]
    monthly_cost_usd = gb_total * price_per_gb_month_usd
    annual_cost_usd = monthly_cost_usd * 12
    return S3StorageEstimate(
        path=None,
        bytes_total=bytes_total,
        gib_total=gib_total,
        gb_total=gb_total,
        storage_class=storage_class,
        price_per_gb_month_usd=price_per_gb_month_usd,
        monthly_cost_usd=monthly_cost_usd,
        annual_cost_usd=annual_cost_usd,
    )


def estimate_s3_path_cost(
    path: Path,
    *,
    storage_class: str = "STANDARD",
    price_table: dict[str, float] | None = None,
) -> S3StorageEstimate:
    resolved_path = path.resolve()
    estimate = estimate_s3_storage_cost(
        path_size_bytes(resolved_path),
        storage_class=storage_class,
        price_table=price_table,
    )
    return S3StorageEstimate(
        path=resolved_path,
        bytes_total=estimate.bytes_total,
        gib_total=estimate.gib_total,
        gb_total=estimate.gb_total,
        storage_class=estimate.storage_class,
        price_per_gb_month_usd=estimate.price_per_gb_month_usd,
        monthly_cost_usd=estimate.monthly_cost_usd,
        annual_cost_usd=estimate.annual_cost_usd,
    )


def aws_s3_sync_command(
    local_path: Path,
    bucket_url: str,
    *,
    storage_class: str = "STANDARD",
    delete: bool = False,
    exclude_cache: bool = True,
) -> str:
    local_path = local_path.resolve()
    command_parts = [
        "aws",
        "s3",
        "sync",
        str(local_path),
        bucket_url,
        f"--storage-class {storage_class}",
    ]
    if exclude_cache:
        command_parts.append("--exclude '*/.cache/*'")
    if delete:
        command_parts.append("--delete")
    return " ".join(command_parts)