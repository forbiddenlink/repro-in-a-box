# Error messages in $new that $old does not have, one JSON string per line. Pages control
# this text, and the quotes stop GitHub from reading a leading "::" as a command.
# Vercel adds a deployment id to asset URLs, so drop it or every deploy looks new.
def errors:
  [.pages[].detectorResults[].issues[]
    | select(.severity == "error" or .severity == "critical")
    | .message
    | gsub("[?&]dpl=[^&\\s]+"; "")]
  | unique;
($new[0] | errors) - ($old[0] | errors) | .[] | @json
