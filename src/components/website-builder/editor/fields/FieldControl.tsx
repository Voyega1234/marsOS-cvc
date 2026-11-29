"use client";

import BooleanField from "./BooleanField";
import BorderField from "./BorderField";
import BoxField from "./BoxField";
import ColorField from "./ColorField";
import CssClassesField from "./CssClassesField";
import CssIdField from "./CssIdField";
import EnumField from "./EnumField";
import GapField from "./GapField";
import IconField from "./IconField";
import ItemsField from "./ItemsField";
import LengthField from "./LengthField";
import LinkField from "./LinkField";
import NumberField from "./NumberField";
import ShadowField from "./ShadowField";
import TextField from "./TextField";
import TypographyField from "./TypographyField";
import type { FieldProps } from "./common";

/** Picks the editor for a field kind. The `asset` kind is not here: it lives in node.assets (AssetPicker). */
export default function FieldControl(props: FieldProps) {
  switch (props.spec.kind.k) {
    case "enum": return <EnumField {...props} />;
    case "text": return <TextField {...props} />;
    case "length": return <LengthField {...props} />;
    case "box": return <BoxField {...props} />;
    case "gap": return <GapField {...props} />;
    case "color": return <ColorField {...props} />;
    case "typography": return <TypographyField {...props} />;
    case "border": return <BorderField {...props} />;
    case "shadow": return <ShadowField {...props} />;
    case "link": return <LinkField {...props} />;
    case "icon": return <IconField {...props} />;
    case "boolean": return <BooleanField {...props} />;
    case "number": return <NumberField {...props} />;
    case "cssId": return <CssIdField {...props} />;
    case "cssClasses": return <CssClassesField {...props} />;
    case "items": return <ItemsField {...props} />;
    case "asset": return null;
  }
}
