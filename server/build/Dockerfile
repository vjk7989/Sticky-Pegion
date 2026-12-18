# Base images default to the public Chainguard images (unpinned). Override with --build-arg BASE_IMAGE=... --build-arg BUILDER_IMAGE=... to pin or mirror them.
ARG BASE_IMAGE=cgr.dev/chainguard/static:latest-glibc
ARG BUILDER_IMAGE=cgr.dev/chainguard/go:latest-dev

FROM ${BASE_IMAGE} AS base

FROM ${BUILDER_IMAGE} AS builder
SHELL ["/bin/sh", "-o", "pipefail", "-c"]

# PACKAGE is required: URL of the sticky-pigeon-team-linux-amd64.tar.gz release tarball (its top-level dir is sticky-pigeon/).
ARG PACKAGE
RUN test -n "$PACKAGE" || (echo "ERROR: PACKAGE build arg is required (URL of the sticky-pigeon linux-amd64 tarball)" >&2 && exit 1)

RUN apk add --no-cache curl

# static has no glibc, so it is installed here.
# Document extraction for file search:
#   poppler-utils: pdfinfo + pdftotext (docconv needs both)
#   unrtf + glibc-iconv: RTF
#   tidy-html5: HTML
#   wv: kept for parity; .doc does not work because wvText is a /bin/sh script
# Packages are installed into a chroot copy of the base, so the apk database (and scanners/SBOMs) track them:
# https://www.chainguard.dev/docs/chainguard/containers/building-and-modifying/install-apks-in-distroless-variants
COPY --from=base / /base-chroot
RUN apk add --no-cache --no-scripts --root /base-chroot \
    glibc \
    ld-linux \
    glibc-iconv \
    mailcap \
    poppler-utils \
    tidy-html5 \
    tzdata \
    unrtf \
    wv \
  && ldconfig -r /base-chroot

# CJK PDFs: Wolfi has no poppler-data package. Pinned and checksummed until it ships one.
ARG POPPLER_DATA_VERSION=0.4.12
ARG POPPLER_DATA_SHA256=c835b640a40ce357e1b83666aabd95edffa24ddddd49b8daff63adb851cdab74
RUN curl -fsSL --retry 3 --connect-timeout 30 --max-time 120 \
      "https://poppler.freedesktop.org/poppler-data-${POPPLER_DATA_VERSION}.tar.gz" \
      -o /tmp/poppler-data.tar.gz \
  && echo "${POPPLER_DATA_SHA256}  /tmp/poppler-data.tar.gz" | sha256sum -c - \
  && tar -xzf /tmp/poppler-data.tar.gz -C /tmp --no-same-owner \
  && mkdir -p /base-chroot/usr/share/poppler /base-chroot/usr/share/licenses/poppler-data \
  && cp -a "/tmp/poppler-data-${POPPLER_DATA_VERSION}/cMap" \
           "/tmp/poppler-data-${POPPLER_DATA_VERSION}/cidToUnicode" /base-chroot/usr/share/poppler/ \
  && cp "/tmp/poppler-data-${POPPLER_DATA_VERSION}/COPYING" \
        "/tmp/poppler-data-${POPPLER_DATA_VERSION}/COPYING.adobe" \
        "/tmp/poppler-data-${POPPLER_DATA_VERSION}/COPYING.gpl2" /base-chroot/usr/share/licenses/poppler-data/ \
  && rm -rf /tmp/poppler-data.tar.gz "/tmp/poppler-data-${POPPLER_DATA_VERSION}"

RUN chown -R 2000:2000 /base-chroot/etc/ssl/certs \
  && chmod 1777 /base-chroot/var/tmp

# Download Sticky Pigeon
RUN mkdir -p /sticky-pigeon/data /sticky-pigeon/plugins /sticky-pigeon/client/plugins \
  && curl -L "$PACKAGE" | tar -xvz \
  && chown -R 2000:2000 /sticky-pigeon /sticky-pigeon/data /sticky-pigeon/plugins /sticky-pigeon/client/plugins

# Create PostgreSQL client SSL directory structure for ssl_mode=require
RUN mkdir -p /sticky-pigeon/.postgresql \
  && chmod 700 /sticky-pigeon/.postgresql

# Final stage using distroless for minimal attack surface
FROM scratch

# Some ENV variables
ENV PATH="/sticky-pigeon/bin:/usr/sbin:/usr/bin:/sbin:/bin"
ENV MM_SERVICESETTINGS_ENABLELOCALMODE="true"
ENV MM_INSTALL_TYPE="docker"

COPY --from=builder /base-chroot /
COPY --from=builder --chown=2000:2000 /sticky-pigeon /sticky-pigeon

# Copy passwd including mattermost user
COPY  passwd /etc/passwd

# We should refrain from running as privileged user
USER mattermost

# Healthcheck to make sure container is ready - using mmctl instead of curl for distroless compatibility
HEALTHCHECK --interval=30s --timeout=10s \
  CMD ["/sticky-pigeon/bin/mmctl", "system", "status", "--local"]

# Configure entrypoint and command with proper permissions
WORKDIR /sticky-pigeon
CMD ["/sticky-pigeon/bin/sticky-pigeon"]

EXPOSE 8065 8067 8074

# Declare volumes for mount point directories
VOLUME ["/sticky-pigeon/data", "/sticky-pigeon/logs", "/sticky-pigeon/config", "/sticky-pigeon/plugins", "/sticky-pigeon/client/plugins"]
