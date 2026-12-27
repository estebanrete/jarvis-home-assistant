#!/usr/bin/env python3
"""
J.A.R.V.I.S. Cross-Platform PC Companion Agent (Zero External Dependencies)
Supports Windows 10/11, macOS, and Linux.

Connects to your J.A.R.V.I.S. server using a scoped device token, reports live
telemetry, and executes authorized PC commands (lock, sleep, shutdown, mute,
play_pause, open_url, notify).

Usage:
  python3 pc-agent/jarvis_pc_agent.py --server http://<jarvis-ip>:8787 --token <device-token>
  python3 pc-agent/jarvis_pc_agent.py --server http://127.0.0.1:8787 --token jarvis-local-device-token --dry-run --once
"""

import argparse
import json
import os
import platform
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
import webbrowser


def read_linux_memory_percent():
    try:
        info = {}
        with open("/proc/meminfo", "r", encoding="utf-8") as fh:
            for line in fh:
                parts = line.split(":")
                if len(parts) == 2:
                    info[parts[0].strip()] = int(parts[1].strip().split()[0])
        total = info.get("MemTotal", 0)
        avail = info.get("MemAvailable", 0)
        if total > 0:
            return round(((total - avail) / total) * 100)
    except OSError:
        pass
    return None


def read_cpu_load_percent():
    try:
        load1, _, _ = os.getloadavg()
        cores = os.cpu_count() or 1
        return min(100, round((load1 / cores) * 100))
    except (OSError, AttributeError):
        return None


def execute_os_command(command: str, payload: str, dry_run: bool = False) -> str:
    sys_name = platform.system().lower()
    if dry_run:
        return f"[dry-run] Would execute '{command}' (payload={payload!r}) on {sys_name}"

    if command == "open_url" and payload:
        if not payload.startswith(("http://", "https://")):
            return f"Refused non-HTTP URL: {payload}"
        webbrowser.open(payload)
        return f"Opened URL: {payload}"

    if command == "lock":
        if sys_name == "windows":
            subprocess.run(["rundll32.exe", "user32.dll,LockWorkStation"], check=False)
        elif sys_name == "darwin":
            subprocess.run(["pmset", "displaysleepnow"], check=False)
        else:
            subprocess.run(["loginctl", "lock-session"], check=False)
        return "Workstation locked."

    if command == "sleep":
        if sys_name == "windows":
            subprocess.run(["rundll32.exe", "powrprof.dll,SetSuspendState", "0,1,0"], check=False)
        elif sys_name == "darwin":
            subprocess.run(["pmset", "sleepnow"], check=False)
        else:
            subprocess.run(["systemctl", "suspend"], check=False)
        return "Workstation entering sleep."

    if command == "shutdown":
        if sys_name == "windows":
            subprocess.run(["shutdown", "/s", "/t", "5"], check=False)
        elif sys_name == "darwin":
            subprocess.run(["osascript", "-e", 'tell app "System Events" to shut down'], check=False)
        else:
            subprocess.run(["systemctl", "poweroff"], check=False)
        return "Workstation shutting down."

    if command == "mute":
        if sys_name == "darwin":
            subprocess.run(
                ["osascript", "-e", "set volume output muted (not (output muted of (get volume settings)))"],
                check=False,
            )
        elif sys_name == "linux":
            subprocess.run(["pactl", "set-sink-mute", "@DEFAULT_SINK@", "toggle"], check=False)
        elif sys_name == "windows":
            ps = "$w = New-Object -ComObject WScript.Shell; $w.SendKeys([char]173)"
            subprocess.run(["powershell", "-NoProfile", "-Command", ps], check=False)
        return "Audio mute toggled."

    if command == "play_pause":
        if sys_name == "linux":
            subprocess.run(["playerctl", "play-pause"], check=False)
        elif sys_name == "windows":
            ps = "$w = New-Object -ComObject WScript.Shell; $w.SendKeys([char]179)"
            subprocess.run(["powershell", "-NoProfile", "-Command", ps], check=False)
        return "Media play/pause toggled."

    if command == "notify":
        msg = payload or "Notification from J.A.R.V.I.S."
        if sys_name == "darwin":
            subprocess.run(
                ["osascript", "-e", f'display notification "{msg.replace(chr(34), "")}" with title "J.A.R.V.I.S."'],
                check=False,
            )
        elif sys_name == "linux":
            subprocess.run(["notify-send", "J.A.R.V.I.S.", msg], check=False)
        else:
            print(f"[J.A.R.V.I.S. NOTIFICATION] {msg}", flush=True)
        return f"Notification delivered: {msg}"

    return f"Ignored unsupported command: {command}"


def poll_once(server_url: str, token: str, device_id: str, name: str, dry_run: bool) -> list:
    endpoint = f"{server_url.rstrip('/')}/api/device/poll"
    body = {
        "deviceId": device_id,
        "name": name,
        "type": "pc",
        "status": "online",
        "os": f"{platform.system()} {platform.release()}",
        "cpuPercent": read_cpu_load_percent(),
        "memoryPercent": read_linux_memory_percent(),
    }
    req = urllib.request.Request(
        endpoint,
        data=json.dumps(body).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "X-Jarvis-Device-Token": token,
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=6) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    results = []
    for item in data.get("commands", []):
        cmd = item.get("command", "")
        payload = item.get("payload", "")
        outcome = execute_os_command(cmd, payload, dry_run=dry_run)
        print(f"[J.A.R.V.I.S. PC Agent] {outcome}", flush=True)
        results.append({"id": item.get("id"), "command": cmd, "outcome": outcome})
    return results


def main():
    parser = argparse.ArgumentParser(description="J.A.R.V.I.S. Cross-Platform PC Companion Agent")
    parser.add_argument("--server", default=os.environ.get("JARVIS_SERVER_URL", "http://127.0.0.1:8787"))
    parser.add_argument("--token", default=os.environ.get("JARVIS_DEVICE_TOKEN", "jarvis-local-device-token"))
    parser.add_argument("--device-id", default="pc")
    parser.add_argument("--name", default=socket.gethostname())
    parser.add_argument("--interval", type=float, default=3.0, help="Polling interval in seconds")
    parser.add_argument("--dry-run", action="store_true", help="Log commands without executing OS actions")
    parser.add_argument("--once", action="store_true", help="Poll once and exit")
    args = parser.parse_args()

    print(
        f"[J.A.R.V.I.S. PC Agent] Connecting '{args.name}' ({args.device_id}) -> {args.server}"
        + (" [DRY RUN]" if args.dry_run else ""),
        flush=True,
    )

    while True:
        try:
            poll_once(args.server, args.token, args.device_id, args.name, args.dry_run)
        except urllib.error.HTTPError as err:
            print(f"[J.A.R.V.I.S. PC Agent] HTTP {err.code}: {err.reason}", file=sys.stderr, flush=True)
            if args.once:
                sys.exit(1)
        except Exception as err:
            print(f"[J.A.R.V.I.S. PC Agent] Connection warning: {err}", file=sys.stderr, flush=True)
            if args.once:
                sys.exit(1)

        if args.once:
            break
        time.sleep(max(1.0, args.interval))


if __name__ == "__main__":
    main()
