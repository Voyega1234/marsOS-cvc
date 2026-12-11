/** Website Monitor layer 2: one place that turns a thrown error into a response for the links routes. */
import { NextResponse } from "next/server";
import { WmError, isMissingStorage, serverError } from "../server";
import { LINKS_STORAGE_MESSAGE } from "./store";

export function linksError(e: unknown): NextResponse {
  if (!(e instanceof WmError) && isMissingStorage(e)) {
    return NextResponse.json({ error: LINKS_STORAGE_MESSAGE, storageMissing: true }, { status: 503 });
  }
  return serverError(e);
}
