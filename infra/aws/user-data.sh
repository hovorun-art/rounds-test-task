#!/bin/sh
# First boot of the host: Docker and its Compose plugin; the deploy sends the stack over SSM.
set -eu
dnf install -y docker
systemctl enable --now docker
mkdir -p /usr/libexec/docker/cli-plugins
curl -fsSL -o /usr/libexec/docker/cli-plugins/docker-compose \
  https://github.com/docker/compose/releases/download/v5.6.1/docker-compose-linux-aarch64
chmod +x /usr/libexec/docker/cli-plugins/docker-compose
mkdir -p /opt/competitor-pulse
