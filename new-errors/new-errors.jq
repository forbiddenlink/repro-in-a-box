# Error messages in $new that $old does not have, one JSON string per line. Pages control
# this text, and the quotes stop GitHub from reading a leading "::" as a command.
# Vercel adds a deployment id to asset URLs, so drop it or every deploy looks new.
def host: (capture("https?://(?<h>[^/:?#\\s]+)") // {h: ""}).h | ltrimstr("www.");

# Cloudflare's bot check refuses the scanner at a new random address every time.
def bot_check: test("^Request failed: \\S+ https://([a-z0-9-]+\\.)*challenges\\.cloudflare\\.com/");

# Another site that is down, slow or refusing the scanner. A page that is gone (404, 410) counts.
def outside_refusal($site):
  if startswith("Unreachable link: ") or test("^Broken link: .*\\(HTTP (403|429|5\\d\\d)\\)$"; "s")
  then (sub("^.* → "; ""; "s") | host) != $site
  else false end;

def slow_page: startswith("Page did not finish loading: ") and contains("Timeout");

def errors:
  (.url | host) as $site
  | [.pages[].detectorResults[].issues[]
      | select(.severity == "error" or .severity == "critical")
      | .message
      | gsub("[?&]dpl=[^&\\s]+"; "")
      | select((bot_check or outside_refusal($site)) | not)]
  | unique
  # One or two slow pages come and go. More than that means the site itself is slow or down.
  | if (map(select(slow_page)) | length) < 3 then map(select(slow_page | not)) else . end;

($new[0] | errors) - ($old[0] | errors) | .[] | @json
