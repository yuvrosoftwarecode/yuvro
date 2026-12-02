from dataclasses import dataclass, field
from typing import Optional, Dict, Any


@dataclass
class AIStreamChunk:
    """Standardized streaming chunk emitted by all AI providers."""
    text: str = ""
    tokens_used: Optional[int] = None
    prompt_tokens: Optional[int] = None
    completion_tokens: Optional[int] = None
    is_final: bool = False
    metadata: Dict[str, Any] = field(default_factory=dict)


@dataclass
class AIResponse:
    """Standardized non-streaming response returned by all AI providers."""
    response: str
    tokens_used: Optional[int] = None
    response_time_ms: int = 0
    metadata: Dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "response": self.response,
            "tokens_used": self.tokens_used,
            "response_time_ms": self.response_time_ms,
            "metadata": self.metadata,
        }
