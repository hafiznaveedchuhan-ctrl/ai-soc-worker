#!/bin/sh
# rsyslog writes sshd auth events (with a syslog header: "<host> sshd[pid]: ...") to /var/log/auth.log.
# The Wazuh agent on Debian 12 does NOT monitor auth.log by default, so we add it (once) before starting it.
set -e
CONF=/var/ossec/etc/ossec.conf
if ! grep -q '<location>/var/log/auth.log</location>' "$CONF"; then
  cat >> "$CONF" <<'EOF'
<ossec_config>
  <localfile>
    <log_format>syslog</log_format>
    <location>/var/log/auth.log</location>
  </localfile>
</ossec_config>
EOF
fi
rm -f /run/rsyslogd.pid   # a stale pid file after `docker restart` would stop rsyslogd
rsyslogd
/var/ossec/bin/wazuh-control start
# No -e: sshd logs through syslog (rsyslog), so the lines carry the header Wazuh's sshd decoder needs.
exec /usr/sbin/sshd -D
