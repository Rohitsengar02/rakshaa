# Rakshaa WhatsApp gateway: the official OpenWA image plus a keep-awake ping for Render's free plan.
FROM ghcr.io/rmyndharis/openwa:0.40.0
COPY --chmod=755 start.sh /usr/local/bin/rakshaa-start.sh
# The image's ENTRYPOINT (dumb-init + docker-entrypoint.sh) still runs first and drops to the openwa user.
CMD ["/usr/local/bin/rakshaa-start.sh"]
