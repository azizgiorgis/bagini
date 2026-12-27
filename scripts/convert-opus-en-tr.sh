#!/usr/bin/env bash
set -euo pipefail

# Converts Helsinki-NLP/opus-mt_tiny_eng-tur (Apache-2.0) native Marian .npz weights
# into Bergamot WASM-compatible intgemm8 model + binary lexical shortlist (.s2t.bin).
#
# Intended to run on an Ubuntu 22.04/24.04 machine or GitHub Actions runner with:
#   cmake, ninja-build, g++, libopenblas-dev, libprotobuf-dev, protobuf-compiler,
#   libpcre2-dev, libboost-all-dev, python3-numpy, python3-sentencepiece, gzip, curl
#
# Optional env vars:
#   WORK_DIR=./work-en-tr
#   OUT_DIR=./out-en-tr
#   TOOLS_DIR=./tools-bin
#   PARALLEL_SENTENCES=200000
#   GEMM_MODE=both              # int8shiftAll | int8shiftAlphaAll | both
#   PARALLEL_EN=/path/to/en.txt # Optional local parallel corpus (source)
#   PARALLEL_TR=/path/to/tr.txt # Optional local parallel corpus (target)
#   DEVTEST_EN=/path/to/dev.en  # Optional calibration lines for int8shiftAlphaAll

WORK_DIR="${WORK_DIR:-./work-en-tr}"
OUT_DIR="${OUT_DIR:-./out-en-tr}"
TOOLS_DIR="${TOOLS_DIR:-./tools-bin}"
PARALLEL_SENTENCES="${PARALLEL_SENTENCES:-200000}"
GEMM_MODE="${GEMM_MODE:-both}"
HF_BASE="https://huggingface.co/Helsinki-NLP/opus-mt_tiny_eng-tur/resolve/main"

PIN_NPZ_SHA256="3efa24a6d2d829880e0b94506ec2f5155b71377f7b5d6da7578678f88ff2bc4f"
PIN_SPM_SHA256="fe55e84b94d17b424eafba19d1e4815a90b23cd52138b9cdb1072d1b65c9795c"

# Pinned upstream refs
MARIAN_REPO="https://github.com/browsermt/marian-dev.git"
MARIAN_REF="master"
FAST_ALIGN_REPO="https://github.com/clab/fast_align.git"
EXTRACT_LEX_REPO="${EXTRACT_LEX_REPO:-https://github.com/marian-nmt/extract-lex.git}"
EXTRACT_LEX_REF="${EXTRACT_LEX_REF:-42fa605b53f32eaf6c6e0b5677255c21c91b3d49}"
EXTRACT_LEX_TARBALL_URL="${EXTRACT_LEX_TARBALL_URL:-https://github.com/marian-nmt/extract-lex/archive/${EXTRACT_LEX_REF}.tar.gz}"
MOZ_EXTRACT_STATS_URL="https://raw.githubusercontent.com/mozilla/translations/main/pipeline/quantize/extract_stats.py"
MOZ_PRUNE_SHORTLIST_URL="https://raw.githubusercontent.com/mozilla/translations/main/pipeline/alignments/prune_shortlist.py"

mkdir -p "${WORK_DIR}/src" "${WORK_DIR}/model" "${WORK_DIR}/data" "${OUT_DIR}" "${TOOLS_DIR}"
TOOLS_DIR="$(cd "${TOOLS_DIR}" && pwd)"
WORK_DIR="$(cd "${WORK_DIR}" && pwd)"
OUT_DIR="$(cd "${OUT_DIR}" && pwd)"
export PATH="${TOOLS_DIR}:${PATH}"
export GIT_TERMINAL_PROMPT=0

verify_sha256() {
  local file="$1"
  local expected="$2"
  local actual
  actual="$(sha256sum "${file}" | awk '{print $1}')"
  if [[ "${actual}" != "${expected}" ]]; then
    echo "ERROR: SHA-256 mismatch for ${file}: expected=${expected} actual=${actual}" >&2
    exit 1
  fi
}

echo "=== [1/6] Download and verify Helsinki-NLP/opus-mt_tiny_eng-tur Marian files ==="
MODEL_NPZ="${WORK_DIR}/model/final.model.npz.best-perplexity.npz"
DECODER_YML="${WORK_DIR}/model/final.model.npz.best-perplexity.npz.decoder.yml"
VOCAB_SPM="${WORK_DIR}/model/vocab.spm"

if [[ ! -s "${MODEL_NPZ}" ]]; then
  curl -fL --retry 3 -o "${MODEL_NPZ}" "${HF_BASE}/final.model.npz.best-perplexity.npz"
fi
verify_sha256 "${MODEL_NPZ}" "${PIN_NPZ_SHA256}"

if [[ ! -s "${DECODER_YML}" ]]; then
  curl -fL --retry 3 -o "${DECODER_YML}" "${HF_BASE}/final.model.npz.best-perplexity.npz.decoder.yml"
fi

if [[ ! -s "${VOCAB_SPM}" ]]; then
  curl -fL --retry 3 -o "${VOCAB_SPM}" "${HF_BASE}/vocab.spm"
fi
verify_sha256 "${VOCAB_SPM}" "${PIN_SPM_SHA256}"

echo "=== [2/6] Build required native tools (if not already in TOOLS_DIR/PATH) ==="
if ! command -v marian-conv >/dev/null 2>&1 || ! command -v marian-decoder >/dev/null 2>&1; then
  if [[ ! -d "${WORK_DIR}/src/marian-dev/.git" ]]; then
    git clone --depth 1 --branch "${MARIAN_REF}" "${MARIAN_REPO}" "${WORK_DIR}/src/marian-dev"
  fi
  python3 -c 'from pathlib import Path; f = Path("'${WORK_DIR}/src/marian-dev/src/microsoft/quicksand.h'"); t = f.read_text(); f.write_text("#include <cstdint>\n" + t) if "#include <cstdint>" not in t else None'
  cmake -S "${WORK_DIR}/src/marian-dev" -B "${WORK_DIR}/src/marian-dev/build" -G Ninja -DCMAKE_CXX_FLAGS="-Wno-error" \
    -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_POLICY_VERSION_MINIMUM=3.5 \
    -DCOMPILE_CUDA=off \
    -DCOMPILE_CPU=on \
    -DUSE_SENTENCEPIECE=on \
    -DUSE_STATIC_LIBS=off
  cmake --build "${WORK_DIR}/src/marian-dev/build" --target marian_conv marian_decoder -j"$(nproc)"
  cp "${WORK_DIR}/src/marian-dev/build/marian-conv" "${TOOLS_DIR}/"
  cp "${WORK_DIR}/src/marian-dev/build/marian-decoder" "${TOOLS_DIR}/"
fi

if ! command -v fast_align >/dev/null 2>&1 || ! command -v atools >/dev/null 2>&1; then
  if [[ ! -d "${WORK_DIR}/src/fast_align/.git" ]]; then
    git clone --depth 1 "${FAST_ALIGN_REPO}" "${WORK_DIR}/src/fast_align"
  fi
  cmake -S "${WORK_DIR}/src/fast_align" -B "${WORK_DIR}/src/fast_align/build" -G Ninja \
    -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_POLICY_VERSION_MINIMUM=3.5
  cmake --build "${WORK_DIR}/src/fast_align/build" -j"$(nproc)"
  cp "${WORK_DIR}/src/fast_align/build/fast_align" "${TOOLS_DIR}/"
  cp "${WORK_DIR}/src/fast_align/build/atools" "${TOOLS_DIR}/"
fi

if ! command -v extract_lex >/dev/null 2>&1; then
  EXTRACT_LEX_SRC="${WORK_DIR}/src/extract-lex"
  if [[ ! -f "${EXTRACT_LEX_SRC}/CMakeLists.txt" ]]; then
    rm -rf "${EXTRACT_LEX_SRC}"
    if ! GIT_TERMINAL_PROMPT=0 git clone --depth 1 "${EXTRACT_LEX_REPO}" "${EXTRACT_LEX_SRC}"; then
      echo "WARN: git clone failed for ${EXTRACT_LEX_REPO}; trying tarball fallback ${EXTRACT_LEX_TARBALL_URL}" >&2
      rm -rf "${EXTRACT_LEX_SRC}"
      mkdir -p "${EXTRACT_LEX_SRC}"
      EXTRACT_LEX_TGZ="${WORK_DIR}/src/extract-lex.tar.gz"
      if ! curl -fL --retry 3 -o "${EXTRACT_LEX_TGZ}" "${EXTRACT_LEX_TARBALL_URL}" \
        || ! tar -xzf "${EXTRACT_LEX_TGZ}" -C "${EXTRACT_LEX_SRC}" --strip-components=1 \
        || [[ ! -f "${EXTRACT_LEX_SRC}/CMakeLists.txt" ]]; then
        rm -rf "${EXTRACT_LEX_SRC}" "${EXTRACT_LEX_TGZ}"
        echo "ERROR: Could not fetch extract-lex from ${EXTRACT_LEX_REPO} or tarball ${EXTRACT_LEX_TARBALL_URL}." >&2
        exit 1
      fi
      rm -f "${EXTRACT_LEX_TGZ}"
    fi
  fi
  cmake -S "${EXTRACT_LEX_SRC}" -B "${EXTRACT_LEX_SRC}/build" -G Ninja \
    -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_POLICY_VERSION_MINIMUM=3.5
  cmake --build "${EXTRACT_LEX_SRC}/build" -j"$(nproc)"
  cp "${EXTRACT_LEX_SRC}/build/extract_lex" "${TOOLS_DIR}/"
fi

curl -fL --retry 3 -o "${WORK_DIR}/extract_stats.py" "${MOZ_EXTRACT_STATS_URL}"
curl -fL --retry 3 -o "${WORK_DIR}/prune_shortlist.py" "${MOZ_PRUNE_SHORTLIST_URL}"

echo "=== [3/6] Prepare parallel en-tr corpus for alignment & shortlist ==="
CORPUS_EN="${WORK_DIR}/data/corpus.en"
CORPUS_TR="${WORK_DIR}/data/corpus.tr"

if [[ -n "${PARALLEL_EN:-}" && -n "${PARALLEL_TR:-}" ]]; then
  head -n "${PARALLEL_SENTENCES}" "${PARALLEL_EN}" > "${CORPUS_EN}"
  head -n "${PARALLEL_SENTENCES}" "${PARALLEL_TR}" > "${CORPUS_TR}"
elif [[ ! -s "${CORPUS_EN}" || ! -s "${CORPUS_TR}" ]]; then
  echo "Downloading OPUS Tatoeba en-tr parallel corpus sample..."
  TATOEBA_ZIP="${WORK_DIR}/data/en-tr.txt.zip"
  curl -fL --retry 3 -o "${TATOEBA_ZIP}" \
    "https://object.pouta.csc.fi/OPUS-Tatoeba/v2023-04-12/moses/en-tr.txt.zip"
  python3 - "${TATOEBA_ZIP}" "${CORPUS_EN}" "${CORPUS_TR}" "${PARALLEL_SENTENCES}" <<'PY'
import sys, zipfile
zip_path, out_en, out_tr, limit = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
with zipfile.ZipFile(zip_path) as zf:
    en_name = next(n for n in zf.namelist() if n.endswith(".en"))
    tr_name = next(n for n in zf.namelist() if n.endswith(".tr"))
    with zf.open(en_name) as fe, zf.open(tr_name) as ft, \
         open(out_en, "w", encoding="utf-8") as oe, \
         open(out_tr, "w", encoding="utf-8") as ot:
        count = 0
        for le, lt in zip(fe, ft):
            se = le.decode("utf-8", errors="ignore").strip()
            st = lt.decode("utf-8", errors="ignore").strip()
            if not se or not st:
                continue
            oe.write(se + "\n")
            ot.write(st + "\n")
            count += 1
            if count >= limit:
                break
print(f"Prepared {count} parallel sentences.")
PY
fi

echo "=== [4/6] SentencePiece encode, align, extract_lex, prune, and build binary shortlist ==="
SPM_EN="${WORK_DIR}/data/corpus.spm.en"
SPM_TR="${WORK_DIR}/data/corpus.spm.tr"
FAST_IN="${WORK_DIR}/data/corpus.fastalign"
ALN_FWD="${WORK_DIR}/data/aln.fwd"
ALN_REV="${WORK_DIR}/data/aln.rev"
ALN_SYM="${WORK_DIR}/data/corpus.aln"
LEX_S2T="${WORK_DIR}/data/lex.s2t"
LEX_T2S="${WORK_DIR}/data/lex.t2s"
VOCAB_TXT="${WORK_DIR}/data/vocab.txt"
LEX_PRUNED="${WORK_DIR}/data/lex.s2t.pruned"
SHORTLIST_BIN="${OUT_DIR}/lex.50.50.entr.s2t.bin"

python3 - "${VOCAB_SPM}" "${CORPUS_EN}" "${CORPUS_TR}" "${SPM_EN}" "${SPM_TR}" "${FAST_IN}" "${VOCAB_TXT}" <<'PY'
import sys, sentencepiece as spm
model_path, in_en, in_tr, out_en, out_tr, out_fa, out_vocab = sys.argv[1:8]
sp = spm.SentencePieceProcessor(model_file=model_path)
with open(out_vocab, "w", encoding="utf-8") as fv:
    for i in range(sp.get_piece_size()):
        fv.write(f"{sp.id_to_piece(i)}\t0\n")
with open(in_en, encoding="utf-8") as fe, open(in_tr, encoding="utf-8") as ft, \
     open(out_en, "w", encoding="utf-8") as oe, open(out_tr, "w", encoding="utf-8") as ot, \
     open(out_fa, "w", encoding="utf-8") as ofa:
    for le, lt in zip(fe, ft):
        pe = " ".join(sp.encode(le.strip(), out_type=str))
        pt = " ".join(sp.encode(lt.strip(), out_type=str))
        if not pe or not pt:
            continue
        oe.write(pe + "\n")
        ot.write(pt + "\n")
        ofa.write(f"{pe} ||| {pt}\n")
PY

fast_align -i "${FAST_IN}" -d -o -v > "${ALN_FWD}"
fast_align -i "${FAST_IN}" -d -o -v -r > "${ALN_REV}"
atools -i "${ALN_FWD}" -j "${ALN_REV}" -c grow-diag-final-and > "${ALN_SYM}"

# Note Mozilla extract_lex argument order: TRG SRC ALN LEX_S2T LEX_T2S
extract_lex "${SPM_TR}" "${SPM_EN}" "${ALN_SYM}" "${LEX_S2T}" "${LEX_T2S}"
grep -v NULL "${LEX_S2T}" | python3 "${WORK_DIR}/prune_shortlist.py" 100 "${VOCAB_TXT}" > "${LEX_PRUNED}"

marian-conv --shortlist "${LEX_PRUNED}" 50 50 0 --dump "${SHORTLIST_BIN}" --vocabs "${VOCAB_SPM}" "${VOCAB_SPM}"

echo "=== [5/6] Quantize model to intgemm8 ==="
cp "${VOCAB_SPM}" "${OUT_DIR}/vocab.entr.spm"
ALPHA_STATUS="skipped"

if [[ "${GEMM_MODE}" == "int8shiftAll" || "${GEMM_MODE}" == "both" ]]; then
  marian-conv \
    --from "${MODEL_NPZ}" \
    --to "${OUT_DIR}/model.entr.intgemm.bin" \
    --gemm-type intgemm8
fi

if [[ "${GEMM_MODE}" == "int8shiftAlphaAll" || "${GEMM_MODE}" == "both" ]]; then
  CALIB_EN="${WORK_DIR}/data/calib.en"
  if [[ -n "${DEVTEST_EN:-}" && -s "${DEVTEST_EN}" ]]; then
    cp "${DEVTEST_EN}" "${CALIB_EN}"
  else
    head -n 2000 "${CORPUS_EN}" > "${CALIB_EN}"
  fi
  set +e
  marian-decoder \
    --models "${MODEL_NPZ}" \
    --vocabs "${VOCAB_SPM}" "${VOCAB_SPM}" \
    --config "${DECODER_YML}" \
    --input "${CALIB_EN}" \
    --output "${WORK_DIR}/data/calib.out.tr" \
    --shortlist "${SHORTLIST_BIN}" false \
    --quiet \
    --quiet-translation \
    --dump-quantmult \
    2> "${WORK_DIR}/data/quantmults"
  DECODE_RC=$?
  set -e
  if [[ "${DECODE_RC}" -eq 0 && -s "${WORK_DIR}/data/quantmults" ]]; then
    ALPHAS_RAW_NPZ="${WORK_DIR}/model/model.alphas.raw.npz"
    ALPHAS_NPZ="${WORK_DIR}/model/model.alphas.npz"
    ALPHAS_BIN="${OUT_DIR}/model.entr.intgemm.alphas.bin"
    rm -f "${ALPHAS_RAW_NPZ}" "${ALPHAS_NPZ}" "${ALPHAS_BIN}"

    set +e
    python3 "${WORK_DIR}/extract_stats.py" \
      "${WORK_DIR}/data/quantmults" \
      "${MODEL_NPZ}" \
      "${ALPHAS_RAW_NPZ}"
    EXTRACT_RC=$?
    set -e

    if [[ "${EXTRACT_RC}" -ne 0 || ! -s "${ALPHAS_RAW_NPZ}" ]]; then
      echo "WARN: extract_stats.py failed (rc=${EXTRACT_RC}); keeping int8shiftAll output if available." >&2
      ALPHA_STATUS="failed-extract-rc-${EXTRACT_RC}"
    else
      set +e
      python3 - "${ALPHAS_RAW_NPZ}" "${ALPHAS_NPZ}" <<'PY'
import struct, sys, zipfile
src_path, dst_path = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(src_path, "r") as zsrc, \
     zipfile.ZipFile(dst_path, "w", compression=zipfile.ZIP_STORED, allowZip64=False) as zdst:
    names = zsrc.namelist()
    if "special:model.yml.npy" not in names:
        raise RuntimeError("missing special:model.yml.npy in model.alphas.npz")
    for info in zsrc.infolist():
        if info.filename.endswith("/"):
            continue
        zdst.writestr(info.filename, zsrc.read(info.filename))

# Verify plain 32-bit ZIP_STORED local headers expected by cnpy::npz_load
with open(dst_path, "rb") as f:
    count = 0
    while True:
        hdr = f.read(30)
        if len(hdr) < 4:
            raise RuntimeError("truncated zip archive")
        sig = struct.unpack("<I", hdr[:4])[0]
        if sig == 0x02014B50:
            break
        if sig != 0x04034B50 or len(hdr) < 30:
            raise RuntimeError(f"unexpected zip local header sig={hex(sig)}")
        _, _, flags, comp, _, _, _, csize, usize, nlen, elen = struct.unpack("<IHHHHHIIIHH", hdr)
        if flags != 0 or comp != 0 or elen != 0 or csize == 0 or csize != usize:
            raise RuntimeError(f"non-cnpy header: flags={hex(flags)} comp={comp} elen={elen} csize={csize} usize={usize}")
        f.seek(nlen + csize, 1)
        count += 1
print(f"Repacked and verified {count} entries in {dst_path} (ZIP_STORED, no ZIP64/data descriptors).")
PY
      REPACK_RC=$?
      set -e

      if [[ "${REPACK_RC}" -ne 0 || ! -s "${ALPHAS_NPZ}" ]]; then
        rm -f "${ALPHAS_NPZ}"
        echo "WARN: model.alphas.npz repack/verification failed (rc=${REPACK_RC}); keeping int8shiftAll output if available." >&2
        ALPHA_STATUS="failed-repack-rc-${REPACK_RC}"
      else
        set +e
        marian-conv \
          --from "${ALPHAS_NPZ}" \
          --to "${ALPHAS_BIN}" \
          --gemm-type intgemm8
        CONV_RC=$?
        set -e
        if [[ "${CONV_RC}" -eq 0 && -s "${ALPHAS_BIN}" ]]; then
          ALPHA_STATUS="ok"
        else
          rm -f "${ALPHAS_BIN}"
          echo "WARN: marian-conv for model.alphas.npz failed (rc=${CONV_RC}); keeping int8shiftAll output if available." >&2
          ALPHA_STATUS="failed-conv-rc-${CONV_RC}"
        fi
      fi
    fi
  else
    echo "WARN: int8shiftAlphaAll calibration failed (rc=${DECODE_RC}); keeping int8shiftAll output if available." >&2
    ALPHA_STATUS="failed-decode-rc-${DECODE_RC}"
  fi
fi

if [[ ! -s "${OUT_DIR}/model.entr.intgemm.alphas.bin" && ! -s "${OUT_DIR}/model.entr.intgemm.bin" ]]; then
  echo "ERROR: No quantized model binary was produced (alphaCalibrationStatus=${ALPHA_STATUS})." >&2
  exit 1
fi

echo "=== [6/6] Gzip bundle and write manifest.json ==="
for raw in "${OUT_DIR}"/model.entr.intgemm*.bin "${SHORTLIST_BIN}" "${OUT_DIR}/vocab.entr.spm"; do
  [[ -f "${raw}" ]] || continue
  gzip -9 -k -f "${raw}"
done

python3 - "${OUT_DIR}" "${ALPHA_STATUS}" "${PARALLEL_SENTENCES}" "${GEMM_MODE}" <<'PY'
import hashlib, json, pathlib, sys
out_dir = pathlib.Path(sys.argv[1])
alpha_status, parallel_n, gemm_mode = sys.argv[2], int(sys.argv[3]), sys.argv[4]

def sha256_file(p: pathlib.Path) -> str:
    h = hashlib.sha256()
    with p.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()

files = []
for gz in sorted(out_dir.glob("*.gz")):
    raw = out_dir / gz.name[:-3]
    files.append({
        "file": gz.name,
        "bytes": gz.stat().st_size,
        "sha256": sha256_file(gz),
        "uncompressedBytes": raw.stat().st_size if raw.exists() else None,
        "uncompressedSha256": sha256_file(raw) if raw.exists() else None,
    })

manifest = {
    "sourceModel": "Helsinki-NLP/opus-mt_tiny_eng-tur",
    "license": "Apache-2.0",
    "pair": "en-tr",
    "gemmMode": gemm_mode,
    "alphaCalibrationStatus": alpha_status,
    "parallelSentences": parallel_n,
    "files": files,
}
(out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
print(json.dumps(manifest, indent=2))
PY
echo "DONE: PoC artifacts written to ${OUT_DIR}"
