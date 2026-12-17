#!/bin/sh
if command -v systemctl >/dev/null 2>&1; then
  systemctl daemon-reload || true
  echo "EveryoneHome installed. Set EH_PUBLIC_URL in /etc/everyonehome/everyonehome.env,"
  echo "then: systemctl enable --now everyonehome && journalctl -u everyonehome  (setup link)"
fi
