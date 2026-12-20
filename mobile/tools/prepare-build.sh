# Sourced by the app's build scripts (refresh-on-iphone.command, make-ipa.command, deploy-testflight.command) before xcodebuild, with
# SCRIPT_DIR (mobile/) and REPO_DIR set:
#   1. builds the file viewer the app carries (web/tools/viewer-app.mjs → CbaseMobile/Viewer/viewer.html, ignored by git; spec
#      "Datei-Viewer" step 3). Without it the app shows files in its plain text view — so a build script never goes on without it.
#   2. with CBASE_LINK_DOMAIN (the server's host name, from deploy.local.json `mobile.linkDomain`; never in the repo) the entitlements
#      for Universal Links: a copy of CbaseMobile.entitlements plus `applinks:<host>`, handed to xcodebuild as LINK_SETTING. Without
#      it the app builds as before, without associated domains.
echo "Building the file viewer …"
node "$REPO_DIR/web/tools/viewer-app.mjs" "$SCRIPT_DIR/CbaseMobile/Viewer/viewer.html" \
  || { echo "The file viewer could not be built (npm ci in web/?)." >&2; exit 1; }

LINK_SETTING=""
if [ -n "${CBASE_LINK_DOMAIN:-}" ]; then
  case "$CBASE_LINK_DOMAIN" in
    *[!A-Za-z0-9.-]*|.*|*..*) echo "CBASE_LINK_DOMAIN is not a host name: $CBASE_LINK_DOMAIN" >&2; exit 1 ;;
  esac
  LINK_ENTITLEMENTS="${TMPDIR:-/tmp}/cbase-links-$$.entitlements"
  cp "$SCRIPT_DIR/CbaseMobile/CbaseMobile.entitlements" "$LINK_ENTITLEMENTS"
  /usr/libexec/PlistBuddy \
    -c "Add :com.apple.developer.associated-domains array" \
    -c "Add :com.apple.developer.associated-domains:0 string applinks:$CBASE_LINK_DOMAIN" \
    "$LINK_ENTITLEMENTS" >/dev/null
  LINK_SETTING="CODE_SIGN_ENTITLEMENTS=$LINK_ENTITLEMENTS"
  echo "Universal Links for $CBASE_LINK_DOMAIN"
fi
