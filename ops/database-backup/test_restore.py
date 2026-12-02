import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import restore

KEY = restore.PREFIX + "20261202T030000Z-" + "a" * 32 + ".dump.age"
CIPHERTEXT = b"encrypted recovery fixture"
SHA = hashlib.sha256(CIPHERTEXT).hexdigest()
MANIFEST = {"version": 1, "key": KEY, "sha256": SHA, "bytes": len(CIPHERTEXT),
            "createdAt": "2026-12-02T03:00:00+00:00", "format": "pg_dump-custom+age-x25519",
            "postgresMajor": 18, "recipientSha256": "b" * 64}


class RestoreTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.scratch = Path(self.temp.name)
        self.identity = self.scratch / "identity.txt"
        self.identity.write_text("fixture identity")
        self.env = {"BACKUP_S3_ENDPOINT": "https://fixture.invalid", "BACKUP_BUCKET": "independent-recovery",
                    "AWS_ACCESS_KEY_ID": "readonly-fixture", "AWS_SECRET_ACCESS_KEY": "fixture",
                    "AWS_DEFAULT_REGION": "us-east-1", "RESTORE_OBJECT_KEY": KEY, "RESTORE_EXPECTED_SHA256": SHA,
                    "RESTORE_AGE_IDENTITY_FILE": str(self.identity), "RESTORE_SCRATCH_DIR": str(self.scratch)}
        self.config = restore.configuration(self.env)

    def store(self, manifest=MANIFEST, ciphertext=CIPHERTEXT):
        def fetch(arguments, target, limit):
            content = json.dumps(manifest).encode() if arguments[-3].endswith(".json") else ciphertext
            if len(content) > limit:
                raise ValueError("fixture exceeded download limit")
            target.write_bytes(content)
        return fetch

    def test_reads_only_the_chosen_manifest_and_archive_then_rehearses(self):
        expected = {"appliedMigrations": 2, "unresolvedMigrations": 0, "recordCounts": {"projects": 1}}
        with patch("restore.download", side_effect=self.store()) as fetch, patch("restore.restore_into_disposable_database", return_value=expected) as pg:
            result = restore.rehearse(self.config)
        self.assertEqual(result["restored"], True)
        self.assertEqual(result["sha256"], SHA)
        self.assertEqual(result["recordCounts"], {"projects": 1})
        self.assertEqual([call.args[0][-3] for call in fetch.call_args_list],
                         ["s3://independent-recovery/" + KEY + name for name in (".json", "")])
        self.assertEqual([call.args[2] for call in fetch.call_args_list], [restore.MANIFEST_LIMIT, len(CIPHERTEXT)])
        self.assertEqual(pg.call_args.args[1], self.identity)
        self.assertEqual(list(self.scratch.iterdir()), [self.identity])

    def test_rejects_a_manifest_from_another_producer_receipt_before_reading_ciphertext(self):
        replaced = {**MANIFEST, "sha256": "c" * 64}
        with patch("restore.download", side_effect=self.store(replaced)) as fetch, patch("restore.restore_into_disposable_database") as pg:
            with self.assertRaisesRegex(ValueError, "selected recovery point"):
                restore.rehearse(self.config)
        self.assertEqual(fetch.call_count, 1)
        pg.assert_not_called()

    def test_refuses_corrupt_or_short_ciphertext_before_decryption(self):
        for replacement in [CIPHERTEXT[:-1], b"x" * len(CIPHERTEXT)]:
            with self.subTest(ciphertext=replacement), patch("restore.download", side_effect=self.store(ciphertext=replacement)), patch("restore.restore_into_disposable_database") as pg:
                with self.assertRaisesRegex(RuntimeError, "verified producer receipt"):
                    restore.rehearse(self.config)
                pg.assert_not_called()
        self.assertEqual(list(self.scratch.iterdir()), [self.identity])

    def test_rehearsal_download_stops_before_exceeding_the_byte_limit(self):
        path = self.scratch / "discarded"
        with self.assertRaisesRegex(ValueError, "size limit"):
            restore.download([sys.executable, "-c", "import sys; sys.stdout.buffer.write(b'x' * 5000)"], path, 1024)
        self.assertLessEqual(path.stat().st_size, 1024)

    def test_malformed_recovery_points_cannot_select_objects_or_targets(self):
        for name, value in [("RESTORE_OBJECT_KEY", "../unrelated"), ("RESTORE_EXPECTED_SHA256", "not-a-hash"),
                            ("RESTORE_AGE_IDENTITY_FILE", "relative"), ("RESTORE_SCRATCH_DIR", "relative")]:
            with self.subTest(name=name), self.assertRaises(ValueError):
                restore.configuration(dict(self.env, **{name: value}))


if __name__ == "__main__":
    unittest.main()
