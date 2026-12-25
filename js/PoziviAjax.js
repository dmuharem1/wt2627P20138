const PoziviAjax = (function () {
    function formatirajISODatum(datum) {
        const godina = datum.getFullYear();
        const mjesec = String(datum.getMonth() + 1).padStart(2, "0");
        const dan = String(datum.getDate()).padStart(2, "0");

        return `${godina}-${mjesec}-${dan}`;
    }

    function izgradiQueryString(filter) {
        if (!filter || typeof filter !== "object" || Array.isArray(filter)) {
            return "";
        }

        const parametri = new URLSearchParams();

        Object.entries(filter).forEach(([kljuc, vrijednost]) => {
            if (vrijednost === undefined || vrijednost === null || vrijednost === "") {
                return;
            }

            if (vrijednost instanceof Date) {
                if (!Number.isNaN(vrijednost.getTime())) {
                    parametri.append(kljuc, formatirajISODatum(vrijednost));
                }
                return;
            }

            parametri.append(kljuc, String(vrijednost));
        });

        const query = parametri.toString();
        return query ? `?${query}` : "";
    }

    function pripremiTijeloMjerenja(obj) {
        if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
            return obj;
        }

        if (obj.datum instanceof Date && !Number.isNaN(obj.datum.getTime())) {
            return {
                ...obj,
                datum: formatirajISODatum(obj.datum)
            };
        }

        return obj;
    }

    function posaljiZahtjev(metoda, url, tijelo, callback) {
        const opcije = {
            method: metoda
        };

        if (tijelo !== undefined) {
            opcije.headers = {
                "Content-Type": "application/json"
            };
            opcije.body = JSON.stringify(tijelo);
        }

        fetch(url, opcije)
            .then(response => response.text().then(tekst => {
                let odgovor = null;

                if (tekst) {
                    try {
                        odgovor = JSON.parse(tekst);
                    } catch {
                        odgovor = { message: tekst };
                    }
                }

                return {
                    status: response.status,
                    odgovor
                };
            }))
            .then(
                rezultat => {
                    if (typeof callback === "function") {
                        callback(rezultat.status, rezultat.odgovor);
                    }
                },
                () => {
                    if (typeof callback === "function") {
                        callback(0, { message: "Greška u komunikaciji sa serverom." });
                    }
                }
            );
    }

    return {
        dajMjerenja: function (filter, callback) {
            const query = izgradiQueryString(filter);
            posaljiZahtjev("GET", `/api/mjerenja${query}`, undefined, callback);
        },

        dodajMjerenje: function (mjerenje, callback) {
            posaljiZahtjev(
                "POST",
                "/api/mjerenja",
                pripremiTijeloMjerenja(mjerenje),
                callback
            );
        },

        urediMjerenje: function (id, userId, izmjene, callback) {
            posaljiZahtjev(
                "PUT",
                `/api/mjerenja/${encodeURIComponent(id)}`,
                {
                    userId,
                    izmjene: pripremiTijeloMjerenja(izmjene)
                },
                callback
            );
        },

        obrisiMjerenje: function (id, userId, callback) {
            posaljiZahtjev(
                "DELETE",
                `/api/mjerenja/${encodeURIComponent(id)}`,
                { userId },
                callback
            );
        },

        zakljucajMjerenje: function (id, userId, callback) {
            posaljiZahtjev(
                "POST",
                `/api/mjerenja/${encodeURIComponent(id)}/lock`,
                { userId },
                callback
            );
        },

        otkljucajMjerenje: function (id, userId, callback) {
            posaljiZahtjev(
                "DELETE",
                `/api/mjerenja/${encodeURIComponent(id)}/lock`,
                { userId },
                callback
            );
        }
    };
})();

if (typeof window !== "undefined") {
    window.PoziviAjax = PoziviAjax;
}

if (typeof module !== "undefined" && module.exports) {
    module.exports = PoziviAjax;
}
