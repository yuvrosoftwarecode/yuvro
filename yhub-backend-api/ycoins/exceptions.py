class YcoinError(Exception):
    """Base exception for all Ycoin wallet and conversion operations."""
    pass


class InvalidConversionAmountError(YcoinError):
    """Raised when the requested YP amount is invalid or below the minimum block."""
    pass


class InsufficientYPointsError(YcoinError):
    """Raised when the user does not have enough available YP for conversion."""

    def __init__(self, message: str = "Insufficient YP balance", available: int = 0, required: int = 0):
        super().__init__(message)
        self.available = available
        self.required = required


class InsufficientYcoinsError(YcoinError):
    """Raised when the user does not have enough Ycoins for a debit/redemption."""

    def __init__(self, message: str = "Insufficient Ycoins balance", available: int = 0, required: int = 0):
        super().__init__(message)
        self.available = available
        self.required = required


class YPBackendUnavailableError(YcoinError):
    """Raised when the YLabs backend cannot be reached to read or deduct YP."""
    pass


class YPBackendSyncError(YcoinError):
    """Raised when the YLabs backend rejects or fails a YP sync request."""
    pass
