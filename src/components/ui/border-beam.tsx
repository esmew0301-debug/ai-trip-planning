"use client";
// Thin re-export of the `border-beam` package (v1.4.x) so app code imports it from @/components/ui.
import { BorderBeam } from "border-beam";

import type { BorderBeamProps, BorderBeamSize, BorderBeamTheme, BorderBeamColorVariant } from "border-beam";

export type { BorderBeamProps, BorderBeamSize, BorderBeamTheme, BorderBeamColorVariant };

export { BorderBeam };
export default BorderBeam;
