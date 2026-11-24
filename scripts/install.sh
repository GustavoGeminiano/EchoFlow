#!/usr/bin/env bash
set -euo pipefail

YES=0
NO_SHORTCUT=0

for arg in "$@"; do
  case "$arg" in
    -y|--yes)
      YES=1
      ;;
    --no-shortcut)
      NO_SHORTCUT=1
      ;;
    -h|--help)
      cat <<'EOF'
Uso: ./scripts/install.sh [--yes] [--no-shortcut]

Instala dependências (npm ci), Chromium do Playwright, compila o EchoFlow,
exibe os comandos de configuração dos harnesses (sem alterá-los) e opcionalmente
cria o lançador ~/.local/share/applications/echoflow.desktop.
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

echo "=== EchoFlow — Instalador Ubuntu (PDF-44) ==="
echo "Diretório do repositório: $REPO_ROOT"

# 1. Verificar Node.js >= 20
if ! command -v node >/dev/null 2>&1; then
  echo "Erro: Node.js não encontrado no PATH. Instale Node.js >= 20 e tente novamente." >&2
  exit 1
fi

NODE_BIN="$(command -v node)"
NODE_VER="$("$NODE_BIN" -v)"
NODE_MAJOR="$(printf '%s' "$NODE_VER" | sed -E 's/^v([0-9]+)\..*/\1/')"
if ! [[ "$NODE_MAJOR" =~ ^[0-9]+$ ]] || [ "$NODE_MAJOR" -lt 20 ]; then
  echo "Erro: Node.js >= 20 é obrigatório (encontrado: $NODE_VER)." >&2
  exit 1
fi
echo "Node.js verificado: $NODE_VER ($NODE_BIN)"

if ! command -v npm >/dev/null 2>&1 || ! command -v npx >/dev/null 2>&1; then
  echo "Erro: npm/npx não encontrado no PATH." >&2
  exit 1
fi

cd "$REPO_ROOT"

# 2. Instalar dependências
echo ""
echo "[1/4] Executando npm ci..."
npm ci

# 3. Instalar Chromium do Playwright
echo ""
echo "[2/4] Instalando Chromium do Playwright..."
npx playwright install chromium

# 4. Compilar TypeScript
echo ""
echo "[3/4] Compilando EchoFlow (npm run build)..."
npm run build

# 5. Imprimir comandos de configuração dos harnesses (NUNCA altera configs automaticamente)
echo ""
echo "[4/4] Verificando dependências Python do desktop Ubuntu (não altera pacotes do sistema)..."
PY_BIN="${ECHOFLOW_PYTHON:-/usr/bin/python3}"
if command -v "$PY_BIN" >/dev/null 2>&1; then
  MISSING_MODS="$("$PY_BIN" -c "
missing = []
try:
    import gi
    for ns, ver in [('Gst', '1.0'), ('Atspi', '2.0')]:
        try:
            gi.require_version(ns, ver)
        except Exception:
            missing.append(f'{ns}-{ver}')
except Exception:
    missing.append('gi')
try:
    import PIL
except Exception:
    missing.append('PIL')
print(' '.join(missing))
" 2>/dev/null || echo "gi")"
  if [ -n "$MISSING_MODS" ]; then
    echo "Aviso: módulos Python ausentes para captura/AT-SPI2/Set-of-Mark ($MISSING_MODS)."
    echo "Instale no Ubuntu com: sudo apt install python3-gi gir1.2-gst-plugins-base-1.0 gir1.2-atspi-2.0 python3-pil"
  else
    echo "Módulos Python Ubuntu verificados (gi, Gst, Atspi, PIL)."
  fi
else
  echo "Aviso: $PY_BIN não encontrado (necessário para captura desktop no Ubuntu Wayland)."
fi

echo ""
echo "Comandos para conectar Claude Code / Antigravity (nenhuma configuração foi alterada):"
"$NODE_BIN" "$REPO_ROOT/scripts/harness-config.mjs" --desktop

# 6. Criar lançador .desktop (pergunta antes, salvo --yes)
CREATE_SHORTCUT=0
if [ "$NO_SHORTCUT" -eq 1 ]; then
  CREATE_SHORTCUT=0
elif [ "$YES" -eq 1 ]; then
  CREATE_SHORTCUT=1
else
  printf '\nDeseja criar o lançador em ~/.local/share/applications/echoflow.desktop? [s/N] '
  read -r ANSWER || ANSWER=""
  case "$ANSWER" in
    s|S|sim|SIM|y|Y|yes|YES)
      CREATE_SHORTCUT=1
      ;;
    *)
      CREATE_SHORTCUT=0
      ;;
  esac
fi

if [ "$CREATE_SHORTCUT" -eq 1 ]; then
  APP_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
  mkdir -p "$APP_DIR"
  DESKTOP_FILE="$APP_DIR/echoflow.desktop"
  if [ -f "$REPO_ROOT/EchoFlow.sh" ]; then
    chmod +x "$REPO_ROOT/EchoFlow.sh"
    EXEC_LINE="\"$REPO_ROOT/EchoFlow.sh\""
  else
    EXEC_LINE="\"$NODE_BIN\" \"$REPO_ROOT/app/desktop.mjs\""
  fi
  cat > "$DESKTOP_FILE" <<EOF
[Desktop Entry]
Type=Application
Name=EchoFlow
Comment=Controle local observável do computador (127.0.0.1)
Exec=$EXEC_LINE
Path=$REPO_ROOT
Icon=$REPO_ROOT/app/icon.svg
Terminal=false
Categories=Utility;Development;
StartupNotify=false
StartupWMClass=EchoFlow
EOF
  chmod 644 "$DESKTOP_FILE"
  echo "Lançador criado/atualizado (idempotente): $DESKTOP_FILE"
else
  echo ""
  echo "Lançador não criado. Para abrir o app manualmente, execute:"
  echo "  ./EchoFlow.sh"
fi

echo ""
echo "Instalação concluída com sucesso."
