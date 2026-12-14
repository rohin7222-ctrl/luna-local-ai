(function (root) {
  "use strict";

  function createThoughtFilter(emitText) {
    const openingTag = "<think>";
    const closingTag = "</think>";
    let pending = "";
    let insideThought = false;

    function partialTagSuffixLength(text, tag) {
      const lower = text.toLowerCase();
      const target = tag.toLowerCase();
      for (let length = Math.min(lower.length, target.length - 1); length > 0; length -= 1) {
        if (lower.slice(-length) === target.slice(0, length)) return length;
      }
      return 0;
    }

    function consume(finalChunk) {
      while (pending) {
        const lower = pending.toLowerCase();
        const openingIndex = insideThought ? -1 : lower.indexOf(openingTag);
        const closingIndex = lower.indexOf(closingTag);

        if (insideThought) {
          if (closingIndex >= 0) {
            pending = pending.slice(closingIndex + closingTag.length);
            insideThought = false;
            continue;
          }
          if (finalChunk) {
            pending = "";
            return;
          }
          const keep = partialTagSuffixLength(pending, closingTag);
          pending = keep ? pending.slice(-keep) : "";
          return;
        }

        if (closingIndex >= 0 && (openingIndex < 0 || closingIndex < openingIndex)) {
          emitText(pending.slice(0, closingIndex));
          pending = pending.slice(closingIndex + closingTag.length);
          continue;
        }
        if (openingIndex >= 0) {
          emitText(pending.slice(0, openingIndex));
          pending = pending.slice(openingIndex + openingTag.length);
          insideThought = true;
          continue;
        }
        if (finalChunk) {
          emitText(pending);
          pending = "";
          return;
        }

        const keep = Math.max(
          partialTagSuffixLength(pending, openingTag),
          partialTagSuffixLength(pending, closingTag)
        );
        if (keep) {
          emitText(pending.slice(0, -keep));
          pending = pending.slice(-keep);
        } else {
          emitText(pending);
          pending = "";
        }
        return;
      }
    }

    return {
      push(chunk) {
        pending += chunk;
        consume(false);
      },
      finish() {
        consume(true);
      }
    };
  }

  root.createLunaThoughtFilter = createThoughtFilter;
  if (typeof module !== "undefined" && module.exports) module.exports = createThoughtFilter;
})(globalThis);
