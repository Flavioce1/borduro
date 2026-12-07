/**
 * The whisper.cpp release built into the app. To update: change the tag and its commit
 * (`git ls-remote https://github.com/ggml-org/whisper.cpp refs/tags/<tag>^{}`), run `npm run whisper:build`,
 * check a voice question, and update THIRD_PARTY_NOTICES.md. The CI cache key follows this file.
 */
export const WHISPER_CPP = {
  repository: "https://github.com/ggml-org/whisper.cpp.git",
  version: "v1.9.6",
  commit: "96ec4d9823e9d0211944172da35f9f29134af990",
};
