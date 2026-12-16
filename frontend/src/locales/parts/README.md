One JSON file per feature: `{ "en": { "pos": {...} }, "es": { "pos": {...} } }`. They are merged
into the two dictionaries by `../index.ts`, and the key-parity tests cover them.
