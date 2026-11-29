"use client";

import { RotateCcw } from "lucide-react";
import { Chip } from "@/components/ds";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { fieldTable, getEntry, type FieldSpec } from "@/lib/website-builder/tree/catalogue";
import type { WbNode } from "@/lib/website-builder/tree/types";
import { DEVICE_LABEL, type Device, type EditorRenderContext, type EmitOps, type InspectorProps } from "./editor-types";
import FieldControl from "./fields/FieldControl";
import AssetPicker from "./AssetPicker";
import { DEVICE_BADGE, NODE_TYPE_LABEL, fieldLabel } from "./inspector-labels";
import {
  defaultValueFor, hasOwnOverride, hiddenOps, isHidden, readField, resetFieldOps, tokenToLiteral, writeFieldOps, writeTokenOps, type Section,
} from "./inspector-logic";
import TokenSelect from "./TokenSelect";

const SECTIONS: Array<[Section, string]> = [
  ["content", "เนื้อหา"],
  ["style", "สไตล์"],
  ["advanced", "ขั้นสูง"],
];

const DEVICES: Device[] = ["desktop", "tablet", "mobile"];

interface RowProps {
  node: WbNode;
  section: Section;
  fieldKey: string;
  spec: FieldSpec;
  device: Device;
  ctx: EditorRenderContext;
  disabled: boolean;
  onOps: EmitOps;
  onAssetsChanged: () => void;
}

function FieldRow({ node, section, fieldKey, spec, device, ctx, disabled, onOps, onAssetsChanged }: RowProps) {
  const label = fieldLabel(section, fieldKey);
  const onOtherDevice = device !== "desktop";
  const readOnlyHere = onOtherDevice && !spec.r;
  const locked = disabled || readOnlyHere;
  const reading = readField(node, section, fieldKey, device);
  const own = hasOwnOverride(node, section, fieldKey, device);
  const isAsset = spec.kind.k === "asset";
  const canClear = !isAsset && own && (onOtherDevice ? true : !spec.required && !spec.g);

  const body = (() => {
    if (spec.kind.k === "asset") {
      return (
        <AssetPicker
          node={node}
          section={section}
          fieldKey={fieldKey}
          altRequired={spec.kind.altRequired}
          required={spec.required === true}
          ctx={ctx}
          disabled={locked}
          onOps={onOps}
          onAssetsChanged={onAssetsChanged}
        />
      );
    }
    const control = (
      <FieldControl
        spec={spec}
        value={reading.value}
        disabled={locked}
        ctx={ctx}
        onChange={(v) => {
          const ops = writeFieldOps(node, section, fieldKey, device, v);
          if (ops.length > 0) onOps(ops, `แก้${label}`);
        }}
      />
    );
    return (
      <div className="grid gap-2">
        <TokenSelect
          spec={spec}
          tokenId={reading.tokenId}
          tokenIds={ctx.tokenIds}
          ds={ctx.ds}
          disabled={locked}
          onSelect={(id) => {
            if (id !== null) {
              onOps(writeTokenOps(node, section, fieldKey, device, id), `ใช้ค่าจากระบบดีไซน์: ${label}`);
              return;
            }
            // "กำหนดเอง": keep what the token stood for as a literal, so the field is never left empty.
            if (reading.tokenId !== undefined) {
              const literal = tokenToLiteral(spec, reading.tokenId, ctx);
              onOps(writeFieldOps(node, section, fieldKey, device, literal !== undefined ? literal : defaultValueFor(spec)), `กำหนด${label}เอง`);
            }
          }}
        />
        {reading.tokenId === undefined ? control : null}
      </div>
    );
  })();

  return (
    <div className="grid gap-1.5 border-b border-gray-100 pb-3 last:border-b-0">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[13px] font-medium text-brand-navy">
          {label}
          {spec.required ? <span className="text-red-600"> *</span> : null}
        </span>
        {onOtherDevice && spec.r ? <Chip tone="info">{DEVICE_BADGE[device]}</Chip> : null}
        {onOtherDevice && spec.r && reading.inherited ? <Chip tone="muted">ใช้ค่าจากเดสก์ท็อป</Chip> : null}
        {canClear ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="ml-auto h-7 px-2 text-xs"
            disabled={locked}
            onClick={() => onOps(resetFieldOps(node, section, fieldKey, device), onOtherDevice ? `รีเซ็ต${label}` : `ล้าง${label}`)}
          >
            <RotateCcw className="mr-1 h-3.5 w-3.5" />
            {onOtherDevice ? "รีเซ็ต" : "ล้างค่า"}
          </Button>
        ) : null}
      </div>
      {body}
      {readOnlyHere ? <p className="text-xs text-gray-500">แก้ได้ที่เดสก์ท็อป</p> : null}
    </div>
  );
}

function VisibilityBlock({ node, disabled, onOps }: { node: WbNode; disabled: boolean; onOps: EmitOps }) {
  const hiddenCount = DEVICES.filter((d) => isHidden(node, d)).length;
  return (
    <div className="grid gap-1.5 border-b border-gray-100 pb-3">
      <span className="text-[13px] font-medium text-brand-navy">ซ่อนบนอุปกรณ์</span>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {DEVICES.map((d) => {
          const hidden = isHidden(node, d);
          return (
            <label key={d} className="flex items-center gap-2 text-[13px]">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-input"
                checked={hidden}
                // The tree refuses a node hidden on all three devices (E-033).
                disabled={disabled || (!hidden && hiddenCount >= 2)}
                onChange={(e) => onOps(hiddenOps(node, d, e.target.checked), e.target.checked ? `ซ่อนบน${DEVICE_LABEL[d]}` : `แสดงบน${DEVICE_LABEL[d]}`)}
              />
              {DEVICE_LABEL[d]}
            </label>
          );
        })}
      </div>
    </div>
  );
}

export default function Inspector({ node, device, ctx, disabled, onOps, onAssetsChanged }: InspectorProps) {
  const entry = getEntry(node.type);
  const lockedAll = disabled || ctx.locked;
  const typeLabel = NODE_TYPE_LABEL[node.type] ?? node.type;

  return (
    <div className="grid gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-base font-semibold text-brand-navy">{typeLabel}</h3>
        <span className="font-mono text-xs text-gray-500">#{node.id}</span>
      </div>
      {ctx.locked ? <p className="text-xs text-gray-500">โปรเจกต์ถูกล็อกหลังลูกค้าอนุมัติ แก้ไขไม่ได้</p> : null}
      {device !== "desktop" ? (
        <p className="text-xs text-gray-500">กำลังแก้สำหรับ{DEVICE_LABEL[device]}: ค่าที่แก้จะใช้เฉพาะอุปกรณ์นี้</p>
      ) : null}
      {!entry ? (
        <p className="text-sm text-gray-500">ไม่รองรับการแก้ไของค์ประกอบชนิดนี้</p>
      ) : (
        <Tabs defaultValue="content" key={node.id}>
          <TabsList className="w-full">
            {SECTIONS.map(([id, name]) => (
              <TabsTrigger key={id} value={id} className="flex-1">{name}</TabsTrigger>
            ))}
          </TabsList>
          {SECTIONS.map(([section, name]) => {
            const table = fieldTable(entry, section);
            const keys = Object.keys(table);
            return (
              <TabsContent key={section} value={section} className="mt-3 grid gap-3">
                {section === "advanced" ? <VisibilityBlock node={node} disabled={lockedAll} onOps={onOps} /> : null}
                {keys.length === 0 ? <p className="text-sm text-gray-500">ไม่มีตัวเลือกในแท็บ{name}</p> : null}
                {keys.map((key) => {
                  const spec = table[key];
                  if (!spec) return null;
                  return (
                    <FieldRow
                      key={`${node.id}.${section}.${key}.${device}`}
                      node={node}
                      section={section}
                      fieldKey={key}
                      spec={spec}
                      device={device}
                      ctx={ctx}
                      disabled={lockedAll}
                      onOps={onOps}
                      onAssetsChanged={onAssetsChanged}
                    />
                  );
                })}
              </TabsContent>
            );
          })}
        </Tabs>
      )}
    </div>
  );
}
