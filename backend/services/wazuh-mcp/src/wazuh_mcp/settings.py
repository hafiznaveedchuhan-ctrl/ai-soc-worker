"""wazuh-mcp settings (env prefix WAZUH_)."""

from pathlib import Path
from typing import Literal

from pydantic import AliasChoices, Field, SecretStr
from pydantic_settings import SettingsConfigDict
from soc_shared.settings import BaseServiceSettings

DEFAULT_FIXTURES = Path(__file__).resolve().parents[4] / "evals/data/alerts"


class WazuhMcpSettings(BaseServiceSettings):
    model_config = SettingsConfigDict(env_prefix="WAZUH_", env_file=None, extra="ignore")

    mode: Literal["fixture", "live"] = "fixture"
    fixtures_dir: Path = DEFAULT_FIXTURES
    host: str = "127.0.0.1"
    port: int = 8101
    # LIVE mode (ADR-0014): a READ-ONLY indexer user on wazuh-alerts-* only.
    indexer_url: str = Field(
        default="https://127.0.0.1:9200",
        validation_alias=AliasChoices("WAZUH_INDEXER_URL"),
    )
    indexer_user: str = Field(default="", validation_alias=AliasChoices("WAZUH_INDEXER_USER"))
    indexer_password: SecretStr = Field(
        default=SecretStr(""), validation_alias=AliasChoices("WAZUH_INDEXER_PASSWORD")
    )
    # CA of the lab indexer (root-ca.pem). Empty = system CAs.
    indexer_ca: str = Field(default="", validation_alias=AliasChoices("WAZUH_INDEXER_CA"))
    indexer_index: str = "wazuh-alerts-*"
    indexer_timeout_s: float = Field(default=15.0, gt=0)
