#!/usr/bin/env bash
set -e

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

REPO_URL="https://github.com/Alaxroy121/mcp-agent-body.git"
INSTALL_DIR="${HOME}/.local/share/mcp-agent-body"
SERVICE_NAME="mcp-agent-body"
PID_DIR="${INSTALL_DIR}"

echo -e "${BLUE}🦞 MCP Agent Body — Auto Setup & Tunnel${NC}"
echo "=========================================="

# ─── Check prerequisites ──────────────────────────────────────
command -v node >/dev/null 2>&1 || { echo -e "${RED}❌ Node.js is required but not installed.${NC}"; exit 1; }
command -v npm >/dev/null 2>&1 || { echo -e "${RED}❌ npm is required but not installed.${NC}"; exit 1; }

NODE_VERSION=$(node -v | cut -d'v' -f2 | cut -d'.' -f1)
if [ "$NODE_VERSION" -lt 18 ]; then
    echo -e "${RED}❌ Node.js 18+ required. Found: $(node -v)${NC}"
    exit 1
fi

echo -e "${GREEN}✓ Node.js $(node -v) / npm $(npm -v)${NC}"

# ─── Install / Update ─────────────────────────────────────────
if [ -d "$INSTALL_DIR" ]; then
    echo -e "${YELLOW}→ Updating existing install at ${INSTALL_DIR}${NC}"
    cd "$INSTALL_DIR"
    git pull --ff-only 2>/dev/null || true
else
    echo -e "${YELLOW}→ Cloning into ${INSTALL_DIR}${NC}"
    git clone "$REPO_URL" "$INSTALL_DIR"
    cd "$INSTALL_DIR"
fi

# ─── Build ────────────────────────────────────────────────────
echo -e "${YELLOW}→ Installing dependencies...${NC}"
npm ci --silent

echo -e "${YELLOW}→ Building TypeScript...${NC}"
npm run build

# ─── Ask for tunnel ───────────────────────────────────────────
echo ""
echo -e "${BLUE}🔐 Tunnel Setup${NC}"
echo "Choose tunnel provider:"
echo "  1) ngrok (https://ngrok.com) — requires authtoken"
echo "  2) Cloudflare Tunnel (cloudflared) — requires token"
echo "  3) localtunnel (lt) — no token, random URL"
echo "  4) Skip tunnel (local only)"
read -rp "Select [1-4]: " TUNNEL_CHOICE

TUNNEL_PROVIDER=""
TUNNEL_TOKEN=""
TUNNEL_CMD=""

if [ "$TUNNEL_CHOICE" = "1" ]; then
    TUNNEL_PROVIDER="ngrok"
    read -rsp "Enter ngrok authtoken: " TUNNEL_TOKEN
    echo ""
    if ! command -v ngrok >/dev/null 2>&1; then
        echo -e "${YELLOW}→ Installing ngrok...${NC}"
        npm install -g ngrok
    fi
    ngrok config add-authtoken "$TUNNEL_TOKEN" 2>/dev/null || true
    TUNNEL_CMD="ngrok http 3000 --log=stdout"

elif [ "$TUNNEL_CHOICE" = "2" ]; then
    TUNNEL_PROVIDER="cloudflared"
    read -rsp "Enter Cloudflare tunnel token: " TUNNEL_TOKEN
    echo ""
    if ! command -v cloudflared >/dev/null 2>&1; then
        echo -e "${YELLOW}→ Installing cloudflared...${NC}"
        # Try common install methods
        if command -v brew >/dev/null 2>&1; then
            brew install cloudflared
        else
            curl -L --output /tmp/cloudflared.deb https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb 2>/dev/null
            sudo dpkg -i /tmp/cloudflared.deb 2>/dev/null || sudo apt-get install -f -y 2>/dev/null || true
        fi
    fi
    TUNNEL_CMD="cloudflared tunnel --url http://localhost:3000"

elif [ "$TUNNEL_CHOICE" = "3" ]; then
    TUNNEL_PROVIDER="localtunnel"
    if ! command -v lt >/dev/null 2>&1; then
        echo -e "${YELLOW}→ Installing localtunnel...${NC}"
        npm install -g localtunnel
    fi
    TUNNEL_CMD="lt --port 3000"

else
    echo -e "${YELLOW}→ Skipping tunnel (local only on port 3000)${NC}"
fi

# ─── Write env file ───────────────────────────────────────────
cat > "$INSTALL_DIR/.env" <<EOF
PORT=3000
MCP_DATA_DIR=${INSTALL_DIR}/data
EOF

if [ -n "$TUNNEL_TOKEN" ]; then
    echo "TUNNEL_TOKEN=${TUNNEL_TOKEN}" >> "$INSTALL_DIR/.env"
fi

# ─── Start services ───────────────────────────────────────────
echo ""
echo -e "${BLUE}🚀 Starting services...${NC}"

# Kill existing
pkill -f "node dist/index.js" 2>/dev/null || true
if [ -n "$TUNNEL_PROVIDER" ]; then
    pkill -f "$TUNNEL_PROVIDER" 2>/dev/null || true
fi
sleep 1

# Start MCP server
nohup node "$INSTALL_DIR/dist/index.js" --http > "$PID_DIR/mcp.log" 2>&1 &
MCP_PID=$!
echo $MCP_PID > "$PID_DIR/mcp.pid"
echo -e "${GREEN}✓ MCP server started (PID: $MCP_PID, Port: 3000)${NC}"

# Start tunnel
if [ -n "$TUNNEL_CMD" ]; then
    nohup bash -c "$TUNNEL_CMD" > "$PID_DIR/tunnel.log" 2>&1 &
    TUNNEL_PID=$!
    echo $TUNNEL_PID > "$PID_DIR/tunnel.pid"
    echo -e "${GREEN}✓ Tunnel started (PID: $TUNNEL_PID)${NC}"

    # Wait a moment and try to extract URL
    echo -e "${YELLOW}→ Waiting for tunnel URL...${NC}"
    sleep 4

    TUNNEL_URL=""
    if [ "$TUNNEL_PROVIDER" = "ngrok" ]; then
        TUNNEL_URL=$(curl -s http://localhost:4040/api/tunnels | grep -o '"public_url":"[^"]*"' | head -1 | cut -d'"' -f4)
    elif [ "$TUNNEL_PROVIDER" = "cloudflared" ]; then
        TUNNEL_URL=$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' "$PID_DIR/tunnel.log" | head -1)
    elif [ "$TUNNEL_PROVIDER" = "localtunnel" ]; then
        TUNNEL_URL=$(grep -o 'https://[a-z0-9-]*\.loca\.lt' "$PID_DIR/tunnel.log" | head -1)
    fi

    if [ -n "$TUNNEL_URL" ]; then
        echo -e "${GREEN}🔗 Public URL: ${TUNNEL_URL}${NC}"
        echo "$TUNNEL_URL" > "$PID_DIR/tunnel.url"
    else
        echo -e "${YELLOW}⚠ Tunnel running — check ${PID_DIR}/tunnel.log for URL${NC}"
    fi
fi

# ─── Summary ──────────────────────────────────────────────────
echo ""
echo -e "${GREEN}========================================${NC}"
echo -e "${GREEN}  MCP Agent Body is running!${NC}"
echo -e "${GREEN}========================================${NC}"
echo ""
echo -e "  ${BLUE}Local:${NC}   http://localhost:3000"
echo -e "  ${BLUE}MCP:${NC}     http://localhost:3000/mcp"
if [ -n "$TUNNEL_URL" ]; then
    echo -e "  ${BLUE}Public:${NC}  ${TUNNEL_URL}"
    echo -e "  ${BLUE}MCP:${NC}     ${TUNNEL_URL}/mcp"
fi
echo ""
echo -e "  ${YELLOW}Logs:${NC}    ${PID_DIR}/mcp.log"
if [ -n "$TUNNEL_PROVIDER" ]; then
    echo -e "  ${YELLOW}Tunnel:${NC}  ${PID_DIR}/tunnel.log"
fi
echo -e "  ${YELLOW}PIDs:${NC}    ${PID_DIR}/*.pid"
echo ""
echo -e "  ${RED}Stop:${NC}    kill $(cat "$PID_DIR/mcp.pid" 2>/dev/null || echo '<pid>')"
echo ""

# ─── Systemd service option ───────────────────────────────────
if command -v systemctl >/dev/null 2>&1; then
    echo -e "${YELLOW}💡 Want it to start on boot?${NC}"
    read -rp "Install systemd service? [y/N]: " INSTALL_SERVICE
    if [[ "$INSTALL_SERVICE" =~ ^[Yy]$ ]]; then
        SERVICE_FILE="/etc/systemd/system/${SERVICE_NAME}.service"
        sudo tee "$SERVICE_FILE" > /dev/null <<EOF
[Unit]
Description=MCP Agent Body
After=network.target

[Service]
Type=simple
User=${USER}
WorkingDirectory=${INSTALL_DIR}
Environment=PORT=3000
Environment=MCP_DATA_DIR=${INSTALL_DIR}/data
ExecStart=$(which node) ${INSTALL_DIR}/dist/index.js --http
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
        sudo systemctl daemon-reload
        sudo systemctl enable "$SERVICE_NAME"
        echo -e "${GREEN}✓ Systemd service installed: ${SERVICE_NAME}${NC}"
        echo -e "${YELLOW}  Start: sudo systemctl start ${SERVICE_NAME}${NC}"
        echo -e "${YELLOW}  Logs:  sudo journalctl -u ${SERVICE_NAME} -f${NC}"
    fi
fi

echo ""
echo -e "${GREEN}Done!${NC}"
