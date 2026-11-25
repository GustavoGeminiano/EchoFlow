#!/usr/bin/env bash
set -euo pipefail

EMBED_NODE=1
OUT_DEB=""

for arg in "$@"; do
  case "$arg" in
    --no-embed-node)
      EMBED_NODE=0
      ;;
    --out=*)
      OUT_DEB="${arg#*=}"
      ;;
    -h|--help)
      cat <<'EOF'
Uso: ./scripts/package-deb.sh [--no-embed-node] [--out=/caminho/echoflow.deb]

Gera um pacote .deb instalável para Ubuntu/Debian com as dependências nativas
Wayland/PipeWire/AT-SPI2/Pillow/GTK3 declaradas em Depends:.
Por padrão embute o binário Node.js local em /opt/echoflow/runtime/node.
EOF
      exit 0
      ;;
    *)
      echo "Argumento desconhecido: $arg" >&2
      exit 1
      ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$REPO_ROOT"

if ! command -v dpkg-deb >/dev/null 2>&1; then
  echo "Erro: dpkg-deb não encontrado. Instale o pacote dpkg no Ubuntu/Debian." >&2
  exit 1
fi

VERSION="$(node -e "console.log(JSON.parse(require('fs').readFileSync('package.json','utf8')).version || '0.2.0')")"
ARCH="$(dpkg --print-architecture)"
OUT_DEB="${OUT_DEB:-$REPO_ROOT/artifacts/echoflow_${VERSION}_${ARCH}.deb}"
STAGE_DIR="$(mktemp -d)"
chmod 0755 "$STAGE_DIR"
trap 'rm -rf "$STAGE_DIR"' EXIT

BUNDLE_FLAGS=(--out-dir "$STAGE_DIR/opt/echoflow")
DEPENDS_NODE=""
if [ "$EMBED_NODE" -eq 1 ]; then
  BUNDLE_FLAGS+=(--embed-node)
else
  DEPENDS_NODE=", nodejs (>= 20)"
fi

node "$REPO_ROOT/scripts/build-bundle.mjs" "${BUNDLE_FLAGS[@]}"
chmod 0755 "$STAGE_DIR/opt" "$STAGE_DIR/opt/echoflow"

mkdir -p "$STAGE_DIR/DEBIAN" "$STAGE_DIR/usr/bin" "$STAGE_DIR/usr/share/applications" "$STAGE_DIR/usr/share/icons/hicolor/scalable/apps"

cp "$REPO_ROOT/app/icon.svg" "$STAGE_DIR/usr/share/icons/hicolor/scalable/apps/echoflow.svg"

cat > "$STAGE_DIR/usr/bin/echoflow" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
export ECHOFLOW_DATA_DIR="${ECHOFLOW_DATA_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/echoflow}"
exec /opt/echoflow/EchoFlow.sh "$@"
EOF
chmod 0755 "$STAGE_DIR/usr/bin/echoflow"

cat > "$STAGE_DIR/usr/share/applications/echoflow.desktop" <<'EOF'
[Desktop Entry]
Type=Application
Name=EchoFlow
Comment=Controle local observável do computador (127.0.0.1)
Exec=/usr/bin/echoflow
Icon=echoflow
Terminal=false
Categories=Utility;Development;
StartupNotify=false
StartupWMClass=EchoFlow
EOF

cat > "$STAGE_DIR/DEBIAN/control" <<EOF
Package: echoflow
Version: $VERSION
Section: utils
Priority: optional
Architecture: $ARCH
Maintainer: EchoFlow Contributors
Depends: python3, python3-gi, gir1.2-gstreamer-1.0, gstreamer1.0-pipewire, gstreamer1.0-plugins-base, gstreamer1.0-plugins-good, gir1.2-atspi-2.0, python3-pil, gir1.2-gtk-3.0, gir1.2-webkit2-4.1$DEPENDS_NODE
Description: EchoFlow local observable computer-use app and MCP server
 Aplicativo local (127.0.0.1) com captura observável, critério de pronto,
 replay determinístico e integração opcional com API Keys, Ollama, Claude e agy.
EOF

mkdir -p "$(dirname "$OUT_DEB")"
dpkg-deb --build --root-owner-group "$STAGE_DIR" "$OUT_DEB"
echo "Pacote .deb gerado: $OUT_DEB"
