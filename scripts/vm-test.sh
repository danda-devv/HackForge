#!/usr/bin/env bash
# Test end-to-end su una VM Linux reale (Ubuntu cloud image + QEMU/HVF).
#
# Installa l'app nella VM, esegue il wizard completo con hardware, dischi,
# download OpenCore/kext e ocvalidate veri, salva gli screenshot in
# vm-out/ e stampa il riepilogo. Richiede QEMU, curl e hdiutil (macOS).
#
#   ./scripts/vm-test.sh            # macOS, prima volta: scarica l'immagine
#   HF_VM_DIR=/tmp/hf-vm KEEP_VM=1 ./scripts/vm-test.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VM_DIR="${HF_VM_DIR:-/tmp/hf-vm}"
PORT="${HF_VM_PORT:-2222}"
OUT="$ROOT/vm-out"
SSH_KEY="$VM_DIR/hfkey"

need() {
  command -v "$1" >/dev/null 2>&1 || {
    echo "Manca $1. Su macOS: brew install qemu" >&2
    exit 1
  }
}

need qemu-system-x86_64
need qemu-img
need curl
need ssh
mkdir -p "$VM_DIR" "$OUT"

if [ ! -f "$VM_DIR/ubuntu.img" ]; then
  echo "Scarico Ubuntu 24.04 cloud image…"
  curl -fL --progress-bar -o "$VM_DIR/ubuntu.img" \
    https://cloud-images.ubuntu.com/noble/current/noble-server-cloudimg-amd64.img
fi

if [ ! -f "$SSH_KEY" ]; then
  ssh-keygen -t ed25519 -N '' -f "$SSH_KEY" >/dev/null
fi

if [ ! -f "$VM_DIR/seed.iso" ]; then
  echo "Preparo cloud-init…"
  mkdir -p "$VM_DIR/seed"
  printf 'instance-id: hackforge-01\nlocal-hostname: hackforge\n' > "$VM_DIR/seed/meta-data"
  cat > "$VM_DIR/seed/user-data" <<EOF
#cloud-config
hostname: hackforge
users:
  - name: hf
    sudo: ALL=(ALL) NOPASSWD:ALL
    shell: /bin/bash
    ssh_authorized_keys:
      - $(cat "$SSH_KEY.pub")
ssh_pwauth: false
package_update: true
packages:
  - xvfb
  - libgtk-3-0
  - libnss3
  - libasound2t64
  - libgbm1
  - libxss1
  - libxtst6
  - libatk-bridge2.0-0
  - libatk1.0-0
  - libdrm2
  - libxkbcommon0
  - libxcomposite1
  - libxdamage1
  - libxrandr2
  - libpango-1.0-0
  - libcairo2
  - libcups2
  - fonts-dejavu
  - nodejs
  - npm
  - python3
  - unzip
  - tar
  - procps
  - pciutils
  - e2fsprogs
  - util-linux
runcmd:
  - touch /var/lib/hackforge-ready
EOF
  if command -v cloud-localds >/dev/null 2>&1; then
    cloud-localds "$VM_DIR/seed.iso" "$VM_DIR/seed/user-data" "$VM_DIR/seed/meta-data"
  else
    hdiutil makehybrid -quiet -o "$VM_DIR/seed.iso" -hfs -joliet -iso \
      -default-volume-name CIDATA "$VM_DIR/seed"
  fi
fi

if [ ! -f "$VM_DIR/disk.qcow2" ]; then
  qemu-img create -f qcow2 -b "$VM_DIR/ubuntu.img" -F qcow2 "$VM_DIR/disk.qcow2" 24G >/dev/null
fi

SSH_OPTS=(-i "$SSH_KEY" -p "$PORT" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o ConnectTimeout=5)

# HVF su macOS 26 richiede una firma Developer ID con entitlement hypervisor: se
# non c'è, si usa TCG (emulazione, più lento ma funziona ovunque).
ACCEL="${HF_ACCEL:-hvf}"
if [ "$ACCEL" = "hvf" ] && ! qemu-system-x86_64 -accel hvf -machine q35 -cpu host -m 256 \
    -display none -serial none -monitor none -S -daemonize -pidfile "$VM_DIR/probe.pid" 2>/dev/null; then
  echo "HVF non disponibile, passo a TCG (più lento)"
  ACCEL=tcg
fi
[ -f "$VM_DIR/probe.pid" ] && kill "$(cat "$VM_DIR/probe.pid")" 2>/dev/null || true
if [ "$ACCEL" = "hvf" ]; then CPU=host; else CPU=max; fi

echo "Avvio la VM ($ACCEL)…"
qemu-system-x86_64 \
  -machine q35,accel="$ACCEL" -cpu "$CPU" -smp 2 -m 4096 \
  -drive file="$VM_DIR/disk.qcow2",if=virtio \
  -drive file="$VM_DIR/seed.iso",media=cdrom \
  -nic user,model=virtio-net-pci,hostfwd=tcp::"$PORT"-:22 \
  -display none -serial file:"$VM_DIR/serial.log" \
  -pidfile "$VM_DIR/qemu.pid" -daemonize

cleanup() {
  if [ "${KEEP_VM:-0}" != "1" ] && [ -f "$VM_DIR/qemu.pid" ]; then
    kill "$(cat "$VM_DIR/qemu.pid")" 2>/dev/null || true
  fi
}
trap cleanup EXIT

echo "Aspetto cloud-init (max 40 min con TCG)…"
for _ in $(seq 1 240); do
  if ssh "${SSH_OPTS[@]}" hf@127.0.0.1 'test -f /var/lib/hackforge-ready' 2>/dev/null; then
    break
  fi
  sleep 10
done
ssh "${SSH_OPTS[@]}" hf@127.0.0.1 'test -f /var/lib/hackforge-ready' || {
  echo "La VM non è pronta: vedi $VM_DIR/serial.log" >&2
  exit 1
}

echo "Copio il progetto e installo le dipendenze…"
tar -czf "$VM_DIR/hackforge-src.tgz" -C "$ROOT" \
  --exclude=node_modules --exclude=out --exclude=screenshots --exclude=vm-out \
  --exclude='*.tsbuildinfo' .
scp -q "${SSH_OPTS[@]}" "$VM_DIR/hackforge-src.tgz" hf@127.0.0.1:/tmp/
ssh "${SSH_OPTS[@]}" hf@127.0.0.1 'set -e; rm -rf ~/hackforge; mkdir -p ~/hackforge; tar -xzf /tmp/hackforge-src.tgz -C ~/hackforge'

ssh "${SSH_OPTS[@]}" hf@127.0.0.1 'set -e; cd ~/hackforge; npm install --no-audit --no-fund >/tmp/npm.log 2>&1 || { tail -40 /tmp/npm.log; exit 1; }'
ssh "${SSH_OPTS[@]}" hf@127.0.0.1 'set -e; cd ~/hackforge; npm run build >/tmp/build.log 2>&1 || { tail -40 /tmp/build.log; exit 1; }'

echo "Eseguo il wizard completo nella VM…"
ssh "${SSH_OPTS[@]}" hf@127.0.0.1 'set -e; cd ~/hackforge; rm -rf /tmp/hf-shots; xvfb-run -a ./node_modules/.bin/electron scripts/vm-walk.cjs >/tmp/walk.log 2>&1 || { tail -40 /tmp/walk.log; exit 1; }'
scp -q -r "${SSH_OPTS[@]}" hf@127.0.0.1:/tmp/hf-shots/. "$OUT/" || true

echo
echo "Screenshot e riepilogo in $OUT"
if [ -f "$OUT/summary.json" ]; then
  cat "$OUT/summary.json"
fi
