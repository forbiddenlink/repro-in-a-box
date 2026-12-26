# Error messages in $new that $old does not have, one per line.
# Vercel adds a deployment id to asset URLs, so drop it or every deploy looks new.
def errors:
  [.pages[].detectorResults[].issues[]
    | select(.severity == "error" or .severity == "critical")
    | .message
    | gsub("[?&]dpl=[^&\\s]+"; "")]
  | unique;
($new[0] | errors) - ($old[0] | errors) | .[]
