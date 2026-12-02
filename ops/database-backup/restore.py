"""Verify a pinned backup and rehearse recovery in a fresh, socket-only cluster."""
import datetime as dt
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
from threading import Timer

from backup import KEY, PREFIX, file_digest, storage_configuration

MANIFEST_LIMIT = 4096
TRANSFER_TIMEOUT = 1800
DATABASE = "fixflags_rehearsal"
TABLES = ("projects", "audits", "flags", "audit_execution_tasks", "audit_verifier_executions")


def configuration(env):
    storage = storage_configuration(env)
    key, digest = env.get("RESTORE_OBJECT_KEY", ""), env.get("RESTORE_EXPECTED_SHA256", "")
    if not KEY.fullmatch(key) or not key.endswith(".dump.age") or not re.fullmatch(r"[a-f0-9]{64}", digest):
        raise ValueError("Select an archive and SHA-256 from the verified producer receipt")
    identity = Path(env.get("RESTORE_AGE_IDENTITY_FILE", ""))
    scratch = Path(env.get("RESTORE_SCRATCH_DIR", ""))
    if not identity.is_absolute() or not identity.is_file() or not scratch.is_absolute() or not scratch.is_dir():
        raise ValueError("Select the mounted recovery identity and approved scratch storage")
    return {**storage, "key": key, "sha256": digest, "identity": identity, "scratch": scratch}


def validate_manifest(data, config):
    expected = {"version", "createdAt", "key", "bytes", "sha256", "format", "postgresMajor", "recipientSha256"}
    if not isinstance(data, dict) or set(data) != expected or type(data["version"]) is not int or data["version"] != 1:
        raise ValueError("Backup manifest has an unsupported format")
    if (data["key"] != config["key"] or data["sha256"] != config["sha256"] or
            data["format"] != "pg_dump-custom+age-x25519" or type(data["bytes"]) is not int or data["bytes"] < 1 or
            type(data["postgresMajor"]) is not int or not 14 <= data["postgresMajor"] <= 18 or
            not isinstance(data["recipientSha256"], str) or not re.fullmatch(r"[a-f0-9]{64}", data["recipientSha256"])):
        raise ValueError("Backup manifest disagrees with the selected recovery point")
    created = dt.datetime.fromisoformat(data["createdAt"])
    if created.utcoffset() != dt.timedelta(0) or not data["key"].startswith(PREFIX + created.strftime("%Y%m%dT%H%M%SZ-")):
        raise ValueError("Backup manifest has an invalid capture time")
    return data


def stop_process(process):
    if process.poll() is None:
        process.kill()
    process.wait()


def download(arguments, destination, limit):
    with destination.open("wb") as output:
        process = subprocess.Popen(arguments, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL)
        timer = Timer(TRANSFER_TIMEOUT, process.kill)
        timer.start()
        try:
            while chunk := process.stdout.read(min(1024 * 1024, limit + 1)):
                limit -= len(chunk)
                if limit < 0:
                    raise ValueError("Stored object exceeded its verified size limit")
                output.write(chunk)
            if process.wait(timeout=30):
                raise RuntimeError("Stored object could not be read")
        finally:
            timer.cancel()
            process.stdout.close()
            stop_process(process)


def restore_stream(ciphertext, identity, env):
    decrypted = subprocess.Popen(["age", "--decrypt", "--identity", str(identity), str(ciphertext)],
                                 stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL, env=env)
    try:
        restored = subprocess.Popen(["pg_restore", "--no-owner", "--no-privileges", "--exit-on-error",
                                     "--single-transaction", "--dbname", DATABASE], stdin=decrypted.stdout,
                                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=env)
        decrypted.stdout.close()
        try:
            if restored.wait(timeout=1800) or decrypted.wait(timeout=30):
                raise RuntimeError("The encrypted archive did not restore successfully")
        finally:
            stop_process(restored)
    finally:
        decrypted.stdout.close()
        stop_process(decrypted)


def restore_into_disposable_database(ciphertext, identity, directory):
    data, socket = directory / "postgres", directory / "socket"
    socket.mkdir(mode=0o700)
    # No source or remote database settings, credentials or storage keys reach PostgreSQL.
    env = {"PATH": os.environ["PATH"], "LC_ALL": "C", "PGHOST": str(socket), "PGPORT": "5432",
           "PGUSER": "restore", "PGCONNECT_TIMEOUT": "10"}

    def run(*args, timeout=60):
        return subprocess.run(args, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL, timeout=timeout, check=True).stdout

    run("initdb", "-D", str(data), "--auth=trust", "--username=restore", "--no-instructions", "--encoding=UTF8")
    socket_path = str(socket).replace("\\", "\\\\").replace("'", "''")
    with (data / "postgresql.conf").open("a") as stream:
        stream.write(f"\nlisten_addresses = ''\nunix_socket_directories = '{socket_path}'\nunix_socket_permissions = 0700\n")
    pg_ctl = ("pg_ctl", "-D", str(data), "-w", "-t", "45")
    try:
        run(*pg_ctl, "-l", str(directory / "postgres.log"), "start")
        run("createdb", "--template=template0", DATABASE)
        restore_stream(ciphertext, identity, env)
        counts = ", ".join(f"'{table}', (SELECT count(*) FROM {table})" for table in TABLES)
        query = f"""SELECT json_build_object(
          'appliedMigrations', (SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL),
          'unresolvedMigrations', (SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL),
          'recordCounts', json_build_object({counts}));"""
        result = json.loads(run("psql", "-XAt", "--no-password", "--set=ON_ERROR_STOP=1", "--dbname", DATABASE,
                                "--command", query, timeout=180))
        if result["appliedMigrations"] < 1 or result["unresolvedMigrations"] != 0:
            raise RuntimeError("Restored migration history is incomplete")
        return result
    finally:
        if (data / "postmaster.pid").exists():
            run(*pg_ctl, "-m", "immediate", "stop")


def rehearse(config):
    source = f"s3://{config['bucket']}/{config['key']}"
    aws = ["aws", "--endpoint-url", config["endpoint"], "s3", "cp"]
    with tempfile.TemporaryDirectory(prefix="fixflags-restore-", dir=config["scratch"]) as temporary:
        directory = Path(temporary)
        manifest_file, ciphertext = directory / "manifest.json", directory / "database.dump.age"
        download(aws + [source + ".json", "-", "--only-show-errors"], manifest_file, MANIFEST_LIMIT)
        manifest = validate_manifest(json.loads(manifest_file.read_bytes()), config)
        download(aws + [source, "-", "--only-show-errors"], ciphertext, manifest["bytes"])
        if file_digest(ciphertext) != (manifest["bytes"], config["sha256"]):
            raise RuntimeError("Stored backup bytes differ from the verified producer receipt")
        observations = restore_into_disposable_database(ciphertext, config["identity"], directory)
    return {"restored": True, "key": config["key"], "sha256": config["sha256"], "bytes": manifest["bytes"],
            "checkedAt": dt.datetime.now(dt.timezone.utc).isoformat(), **observations}


if __name__ == "__main__":
    try:
        print(json.dumps(rehearse(configuration(os.environ))))
    except Exception:
        print(json.dumps({"restored": False, "error": "Database recovery rehearsal failed; no success receipt issued"}))
        raise SystemExit(1)
