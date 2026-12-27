#!/bin/sh
# Brings the service of cbase to this machine and connects it. The server puts two values in front of it (GET /gw/machine/install):
#   CBASE_SERVER    its address
#   CBASE_PACKAGES  one line per system: <os>-<arch> <version> <sha256> <size>
# Everything is one function called in the last line, so half a file does nothing. It writes below the user's own folders only and asks for
# no password. WHO SIGNED IT is shown once and remembered: a package of somebody else later on is refused, whatever the server says.
cbase_machine() {
  set -eu
  umask 077
  fail() { echo "$1" >&2; echo "Nothing was changed." >&2; exit 1; }
  [ -n "${CBASE_SERVER:-}" ] || fail "This script comes from a cbase server: curl -fsSL https://<your server>/gw/machine/install | sh"
  [ "$(id -u)" -ne 0 ] || fail "Run this as yourself, not as root: what works here later works as the user who installs it."

  os=$(uname -s | tr '[:upper:]' '[:lower:]')
  case "$(uname -m)" in arm64|aarch64) arch=arm64 ;; x86_64|amd64) arch=x64 ;; *) arch=$(uname -m) ;; esac
  # A shell that is translated says x86_64 on Apple silicon too.
  if [ "$os" = darwin ] && [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 1 ]; then arch=arm64; fi
  line=$(printf '%s\n' "${CBASE_PACKAGES:-}" | grep "^$os-$arch " | head -n 1 || true)
  [ -n "$line" ] || fail "$CBASE_SERVER has no package for this system ($os-$arch)."
  [ "$os" = darwin ] || fail "On this system nobody can check who signed a package yet, so none is installed."
  # shellcheck disable=SC2086
  set -- $line
  version=$2; sum=$3; size=$4
  case "$version$sum$size" in *[!0-9a-z.]*) fail "The server names a package that cannot be right." ;; esac

  service="$HOME/Library/Application Support/cbase Machine"
  app="cbase Machine.app"
  program="$service/current/$app/Contents/MacOS/cbase-machine"
  if [ -x "$program" ] && [ "$(readlink "$service/current")" = "versions/$version" ]; then
    echo "Version $version is here already."
  else
    if [ -x "$program" ] && "$program" status >/dev/null 2>&1; then fail "The service runs here already, and updates itself. See: cbase-machine status"; fi
    folder=$(mktemp -d "${TMPDIR:-/tmp}/cbase-machine.XXXXXX")
    trap 'rm -rf "$folder"' EXIT
    trap 'exit 1' HUP INT TERM
    echo "Loading version $version from $CBASE_SERVER ($((size / 1048576)) MB) ..."
    curl --fail --silent --show-error --max-filesize "$size" --output "$folder/package.tar.gz" "$CBASE_SERVER/gw/machine/package/$sum" || fail "The package could not be loaded."
    [ "$(shasum -a 256 "$folder/package.tar.gz" | cut -d ' ' -f 1)" = "$sum" ] || fail "What came is not what the server announced."
    mkdir "$folder/new"
    tar -xzf "$folder/package.tar.gz" -C "$folder/new" || fail "The package cannot be unpacked."
    [ "$(ls -A "$folder/new")" = "$app" ] || fail "The package holds something else than $app."

    codesign --verify --deep --strict -R='anchor apple generic and identifier "dev.cbase.machine"' "$folder/new/$app" 2>/dev/null || fail "The package is not signed, or was changed after it was signed."
    signed=$(codesign -dvv "$folder/new/$app" 2>&1 || true)
    team=$(printf '%s\n' "$signed" | sed -n 's/^TeamIdentifier=//p')
    signer=$(printf '%s\n' "$signed" | sed -n 's/^Authority=//p' | head -n 1)
    case "$team" in ''|*[!A-Z0-9]*) fail "The package does not say who signed it." ;; esac
    known=$(cat "$service/signer" 2>/dev/null || true)
    if [ -n "$known" ]; then
      [ "$known" = "$team" ] || fail "This package is signed by $signer. The service on this machine came from somebody else ($known)."
    else
      echo
      echo "Signed by:  $signer"
      if spctl --assess --type execute "$folder/new/$app" 2>/dev/null; then echo "Checked by Apple: yes"; else echo "Checked by Apple: no"; fi
      echo
      printf 'Install the service of cbase from %s? [y/N] ' "$CBASE_SERVER"
      read -r answer </dev/tty 2>/dev/null || fail "This needs a person: run it in a terminal."
      case "$answer" in y|Y|yes|Yes) ;; *) fail "Not installed." ;; esac
    fi

    mkdir -p "$service/versions"
    printf '%s\n' "$team" >"$service/signer"
    rm -rf "$service/versions/$version"
    mv "$folder/new" "$service/versions/$version"
    # A link of its own, renamed over the old one: `current` never points to nothing.
    ln -sfn "versions/$version" "$service/current.new"
    mv -fh "$service/current.new" "$service/current"
    rm -rf "$folder" # the last command takes the place of this shell, and no trap runs then
  fi

  mkdir -p "$HOME/.local/bin"
  ln -sfn "$program" "$HOME/.local/bin/cbase-machine"
  case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) echo "The command is $HOME/.local/bin/cbase-machine; that folder is not in your PATH." ;; esac
  echo
  "$program" connect "$CBASE_SERVER" </dev/tty
  echo
  exec "$program" check --wait </dev/tty # what is missing here, and the questions of the system while somebody sits in front of it
}
cbase_machine
