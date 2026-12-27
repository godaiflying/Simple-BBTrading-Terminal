from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Server-side settings. Nothing here is ever sent to the browser as a value."""

    model_config = SettingsConfigDict(extra="ignore")

    database_url: str = "postgresql+psycopg://southerly:southerly-local@db:5432/southerly"
    web_port: int = 3100
    # An execution quote older than this cannot support new exposure.
    max_quote_age_s: float = 10.0
    # Orders stuck before broker confirmation for longer than this get reconciled.
    reconcile_after_s: float = 15.0

    # View-only prices. No key needed; blank turns one off.
    coinbase_rest_url: str = "https://api.exchange.coinbase.com"
    coinbase_stream_url: str = "wss://ws-feed.exchange.coinbase.com"
    fred_csv_url: str = "https://fred.stlouisfed.org/graph/fredgraph.csv"

    fred_api_key: str = ""
    ig_demo_api_key: str = ""
    ig_demo_identifier: str = ""
    ig_demo_password: str = ""
    ig_demo_account_id: str = ""
    anthropic_api_key: str = ""
    anthropic_model: str = ""
    openai_api_key: str = ""
    openai_model: str = ""
    gemini_api_key: str = ""
    gemini_model: str = ""
    ollama_base_url: str = ""
    ollama_model: str = ""
    compatible_base_url: str = ""
    compatible_model: str = ""

    @property
    def allowed_hosts(self) -> set[str]:
        return {f"localhost:{self.web_port}", f"127.0.0.1:{self.web_port}"}


settings = Settings()
