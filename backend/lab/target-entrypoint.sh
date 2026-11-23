#!/bin/sh
# rsyslog writes sshd auth events to /var/log/auth.log (the Wazuh agent's default Debian log source).
set -e
rsyslogd
/var/ossec/bin/wazuh-control start
exec /usr/sbin/sshd -D -e 2>>/var/log/auth.log
