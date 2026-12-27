# Third-party licenses

## Bergamot Translator and Mozilla Turkish–English model (MPL-2.0)

Bagin's on-device page translation uses the Bergamot Translator runtime (`@mkljczk/bergamot-translator`) and Mozilla's Turkish-to-English (`tr-en`) tiny model files. The runtime and Mozilla model files are distributed under the Mozilla Public License 2.0 (MPL-2.0). The full license text is included in `MPL-2.0.txt`.

## Helsinki-NLP OPUS-MT tiny English–Turkish model (Apache-2.0)

Bagin's English-to-Turkish (`en-tr`) on-device translation model is derived from [`Helsinki-NLP/opus-mt_tiny_eng-tur`](https://huggingface.co/Helsinki-NLP/opus-mt_tiny_eng-tur), originally distilled by Helsinki-NLP via [OpusDistillery](https://github.com/Helsinki-NLP/OpusDistillery) from Tatoeba-MT (`opusTCv20210807+bt_transformer-big_2022-02-25`).

- **Upstream license:** Apache License 2.0 (`https://www.apache.org/licenses/LICENSE-2.0`).
- **Upstream weights:** `final.model.npz.best-perplexity.npz` (SHA-256: `3efa24a6d2d829880e0b94506ec2f5155b71377f7b5d6da7578678f88ff2bc4f`) and `vocab.spm` (SHA-256: `fe55e84b94d17b424eafba19d1e4815a90b23cd52138b9cdb1072d1b65c9795c`).
- **Modifications (per Apache-2.0 Section 4(b)):** The upstream FP32 Marian `.npz` checkpoint was calibrated and quantized to 8-bit integer format (`intgemm8` / `int8shiftAlphaAll`) using `browsermt/marian-dev` (`marian-decoder`, `marian-conv`), paired with a newly generated binary lexical shortlist (`lex.50.50.entr.s2t.bin`) built from OPUS/Tatoeba parallel data via `fast_align` / `extract_lex`, and gzip-compressed for offline bundling.
- **Bundled `en-tr` SHA-256 hashes:**
  - `model.entr.intgemm.alphas.bin.gz`: `f7172f35b77adc04f4a07f1e04564587864a22bc36f59127c07e907515dc9608`
  - `lex.50.50.entr.s2t.bin.gz`: `a456b214a28349fe17e858fd35fa957f9966930423f74032d52e94dd22b0aeaf`
  - `vocab.entr.spm.gz`: `dd362bccb2d124d60e6450c020d48bde4ffe9a0447d4e62ef142b37b2519e532`

The compressed model files are bundled with Bagin and verified against pinned SHA-256 hashes before translation.
