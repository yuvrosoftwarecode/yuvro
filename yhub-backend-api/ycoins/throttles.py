from rest_framework.throttling import UserRateThrottle


class CoinConversionRateThrottle(UserRateThrottle):
    """Limits YP-to-Ycoin conversion requests to 30 per minute per user."""

    scope = "coin_conversion"
    rate = "30/minute"


class YcoinDeductionRateThrottle(UserRateThrottle):
    """Limits Ycoin deduction requests to 60 per minute per user."""

    scope = "ycoin_deduction"
    rate = "60/minute"
