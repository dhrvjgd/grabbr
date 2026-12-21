import { Schema } from "effect";

export class InvalidMediaUrlError extends Schema.TaggedError<InvalidMediaUrlError>()(
  "InvalidMediaUrlError",
  {
    url: Schema.String,
  },
) {}

export class CookiesFileMissingError extends Schema.TaggedError<CookiesFileMissingError>()(
  "CookiesFileMissingError",
  {
    filePath: Schema.String,
    url: Schema.String,
  },
) {}

export class OutputDirectoryNotSetError extends Schema.TaggedError<OutputDirectoryNotSetError>()(
  "OutputDirectoryNotSetError",
  {
    url: Schema.String,
  },
) {}

export class PreferenceStoreError extends Schema.TaggedError<PreferenceStoreError>()(
  "PreferenceStoreError",
  {
    operation: Schema.String,
    key: Schema.optional(Schema.String),
    cause: Schema.Defect(),
  },
) {}

export class InvalidPreferenceError extends Schema.TaggedError<InvalidPreferenceError>()(
  "InvalidPreferenceError",
  {
    key: Schema.String,
    message: Schema.String,
  },
) {}

export class BinaryNotFoundError extends Schema.TaggedError<BinaryNotFoundError>()(
  "BinaryNotFoundError",
  {
    binary: Schema.String,
    searchedPaths: Schema.Array(Schema.String),
  },
) {}

export class BinarySetupError extends Schema.TaggedError<BinarySetupError>()("BinarySetupError", {
  binary: Schema.String,
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

export class YtDlpError extends Schema.TaggedError<YtDlpError>()("YtDlpError", {
  command: Schema.String,
  exitCode: Schema.optional(Schema.Number),
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

export class SingleInstanceError extends Schema.TaggedError<SingleInstanceError>()(
  "SingleInstanceError",
  {
    lockFile: Schema.String,
    existingPid: Schema.optional(Schema.Number),
  },
) {}

export class DesktopBridgeError extends Schema.TaggedError<DesktopBridgeError>()(
  "DesktopBridgeError",
  {
    operation: Schema.String,
    message: Schema.optional(Schema.String),
    cause: Schema.optional(Schema.Defect()),
  },
) {}
