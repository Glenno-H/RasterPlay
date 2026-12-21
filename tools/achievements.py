"""Optional, local RetroAchievements progress export. No credentials go to RasterPlay."""
import argparse
import getpass
import json
from pathlib import Path
import urllib.parse
import urllib.request

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("username")
    parser.add_argument("game_id", type=int)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if args.output.exists():
        parser.error("Use a new output file.")
    params = urllib.parse.urlencode(dict(u=args.username, g=args.game_id,
                                         y=getpass.getpass("RetroAchievements web API key: ")))
    url = "https://retroachievements.org/API/API_GetGameInfoAndUserProgress.php?" + params
    try:
        with urllib.request.build_opener(NoRedirect).open(url, timeout=20) as response:
            data = json.loads(response.read(5 * 1024 * 1024))
        export = {"Title": data["Title"], "ID": args.game_id,
                  "Achievements": {k: {field: row.get(field) for field in
                    ("Title", "Points", "DateEarned", "DateEarnedHardcore")}
                    for k, row in data["Achievements"].items()}}
    except Exception:
        parser.error("Could not fetch progress. Check your username, key and game number.")
    with args.output.open("x", encoding="utf8") as output:
        json.dump(export, output)

if __name__ == "__main__":
    main()
