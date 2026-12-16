#!/bin/sh
# Installs Open Council for someone who does not write code.
# Mac and Linux. Windows uses scripts/install.ps1.
# INSTALL_DRY_RUN=1 prints the plan and does not download or write anything.
set -eu

PREFIX="${PREFIX:-$HOME/.local}"
PACKAGE_NAME="open-council-cli"
REPO="https://github.com/goshtasb/OpenCouncil.git"

say() { printf '%s\n' "$*"; }

node_major() {
  node -p "process.versions.node.split('.')[0]" 2>/dev/null || printf '0\n'
}

have_node() {
  command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1 || return 1
  major=$(node_major)
  [ "$major" -ge 18 ]
}

# A version string npm would accept. Empty or junk means the registry did not answer.
is_version() {
  if printf '%s\n' "$1" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$'; then
    return 0
  fi
  return 1
}

install_from_source() {
  say "Building the current GitHub source instead."
  command -v git >/dev/null 2>&1 || { say "git is not installed, so the source could not be downloaded. Install git and run this again."; exit 1; }
  src=$(mktemp -d)
  git clone --depth 1 "$REPO" "$src" || { say "Could not clone $REPO."; exit 1; }
  (cd "$src" && npm ci && npm run build && npm install -g --prefix "$PREFIX" .) || { say "The build did not finish. council was not installed."; exit 1; }
  rm -rf "$src"
}

if [ "${INSTALL_DRY_RUN:-}" = "1" ]; then
  say "Open Council installer (dry run). Nothing was downloaded or installed."
  if have_node; then
    say "Node.js is already installed ($(node -v)). Open Council needs 18 or newer."
  else
    say "Would install Node.js 22 from https://nodejs.org/dist/latest-v22.x/ into $PREFIX."
  fi
  say "Would install the published latest of $PACKAGE_NAME with: npm install -g --prefix $PREFIX $PACKAGE_NAME"
  say "If that package cannot be installed from npm, would clone $REPO, build it, and install that."
  say "No administrator password is used. The command goes in $PREFIX/bin."
  say "Next, run: council setup"
  exit 0
fi

os=$(uname -s | tr '[:upper:]' '[:lower:]')
case "$os" in
  darwin) node_os=darwin ;;
  linux) node_os=linux ;;
  *)
    say "This installer is for Mac and Linux. On Windows, paste the PowerShell one-liner from the Open Council README."
    exit 1
    ;;
esac

case "$(uname -m)" in
  x86_64|amd64) node_arch=x64 ;;
  arm64|aarch64) node_arch=arm64 ;;
  *)
    say "This installer does not know the CPU $(uname -m). Install Node.js 18 or newer yourself, then run this again."
    exit 1
    ;;
esac

if ! have_node; then
  say "Node.js 18 or newer is not on your PATH. Installing Node.js 22 into $PREFIX."
  command -v curl >/dev/null 2>&1 || { say "curl is not installed, so Node.js could not be downloaded."; exit 1; }
  sums=$(curl -fsSL "https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt") || { say "Could not read the Node.js 22 file list."; exit 1; }
  file=$(printf '%s\n' "$sums" | grep "node-v.*-${node_os}-${node_arch}.tar.gz$" | head -n 1 | awk '{print $2}')
  [ -n "$file" ] || { say "The Node.js 22 file list had no ${node_os}-${node_arch} archive."; exit 1; }
  tmp=$(mktemp -d)
  curl -fsSL "https://nodejs.org/dist/latest-v22.x/${file}" -o "$tmp/node.tar.gz" || { say "Could not download Node.js."; exit 1; }
  tar -xzf "$tmp/node.tar.gz" -C "$tmp"
  top=$(find "$tmp" -mindepth 1 -maxdepth 1 -type d | head -n 1)
  mkdir -p "$PREFIX"
  cp -R "$top"/. "$PREFIX"/
  rm -rf "$tmp"
  export PATH="$PREFIX/bin:$PATH"
  have_node || { say "Node.js was unpacked but node or npm is still not runnable."; exit 1; }
  say "Node.js $(node -v) is installed in $PREFIX."
else
  say "Node.js $(node -v) is already installed."
fi

mkdir -p "$PREFIX"
say "Installing the council command into $PREFIX (no administrator password)."
published=$( { npm view "$PACKAGE_NAME" version 2>/dev/null || true; } | tr -d '[:space:]')
if is_version "$published"; then
  say "npm latest is ${PACKAGE_NAME}@${published}."
  if ! npm install -g --prefix "$PREFIX" "${PACKAGE_NAME}@${published}"; then
    say "npm could not install ${PACKAGE_NAME}@${published}."
    install_from_source
  fi
else
  say "Could not read a published ${PACKAGE_NAME} version from npm."
  install_from_source
fi

say ""
say "Open Council is installed."
say "If the council command is not found, add this line to your shell profile and open a new terminal:"
say "  export PATH=\"$PREFIX/bin:\$PATH\""
say ""
say "Next, run:"
say "  council setup"
say "It asks whether to use the three apps (Claude, Gemini, and Grok) or one OpenRouter key, then runs a short check."
