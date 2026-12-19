import time

from django.core.management.base import BaseCommand

from lab.vibe_eval.scoring_worker import recover_stale_scoring_jobs


class Command(BaseCommand):
    help = "Process pending or stale-leased VibeScoringJob records (e.g. after backend restart)."

    def add_arguments(self, parser):
        parser.add_argument(
            "--once",
            action="store_true",
            help="Run one sweep and exit instead of polling continuously.",
        )
        parser.add_argument(
            "--poll-interval",
            type=float,
            default=5.0,
            help="Seconds between sweeps when running continuously (default: 5.0).",
        )
        parser.add_argument(
            "--limit",
            type=int,
            default=20,
            help="Maximum jobs to claim per sweep.",
        )

    def handle(self, *args, **options):
        once = bool(options.get("once"))
        poll_interval = max(1.0, float(options.get("poll_interval") or 5.0))
        limit = max(1, int(options.get("limit") or 20))

        while True:
            reclaimed = recover_stale_scoring_jobs(limit=limit, sync=True)
            if reclaimed:
                self.stdout.write(
                    self.style.SUCCESS(f"Processed {reclaimed} VibeScoringJob(s).")
                )
            if once:
                break
            time.sleep(poll_interval)
