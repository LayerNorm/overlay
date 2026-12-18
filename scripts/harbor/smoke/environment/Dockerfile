FROM alpine@sha256:5b10f432ef3da1b8d4c7eb6c487f2f5a8f096bc91145e68878dd4a5019afde11
RUN printf '%s\n' '#!/bin/sh' 'exec /bin/sh "$@"' > /bin/bash && chmod +x /bin/bash && echo container-receipt-42 > /tmp/receipt
