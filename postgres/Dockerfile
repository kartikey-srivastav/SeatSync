FROM postgres:16.16-trixie
# pgJDBC sends the host zone ID at startup. Windows JDKs may use this IANA alias.
RUN test -e /usr/share/zoneinfo/Asia/Calcutta || ln -s Kolkata /usr/share/zoneinfo/Asia/Calcutta
