#!/usr/bin/env bash
set -e

INSTALL_DIR="${HOME}/.local/share/mcp-agent-body"
PID_DIR="$INSTALL_DIR"

cd "$INSTALL_DIR"

# Load env
[ -f .env ] && export $(grep -v '^#' .env | xargs)

PORT="${PORT:-3000}"

# Kill existing
pkill -f "node dist/index.js" 2>/dev/null || true
sleep 1

# Start MCP server
nohup node "$INSTALL_DIR/dist/index.js" --http > "$PID_DIR/mcp.log" 2>&1 &
MCP_PID=$!
echo $MCP_PID > "$PID_DIR/mcp.pid"

echo "MCP Agent Body started (PID: $MCP_PID, Port: $PORT)"
echo "Local: http://localhost:$PORT"
echo "MCP:   http://localhost:$PORT/mcp"
echo "Logs:  $PID_DIR/mcp.log"
