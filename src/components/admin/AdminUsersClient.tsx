"use client";

import { useState } from "react";
import { Plus, X, Check, Eye, EyeOff, KeyRound, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { CLIENT_LOGIN_EMAIL_DOMAIN } from "@/lib/client-login";
import { CLIENT_LOGIN_PATH } from "@/lib/login-paths";

interface UserProject {
  projectId: string;
  projectName: string;
}

interface RadarProjectOption {
  id: string;
  name: string;
}

interface UserRow {
  id: string;
  name: string;
  email: string;
  role: string;
  status: string;
  createdAt: string;
  passwordPlain: string | null;
  clientProjects: UserProject[];
  radarProjects?: RadarProjectOption[];
}

interface ProjectOption {
  id: string;
  name: string;
  clientName: string;
}

interface LoginCheckResult {
  ok: boolean;
  code: string;
  message: string;
  detail?: string;
  username: string;
  repairable: boolean;
  repaired?: boolean;
}

type LoginCheckState = { loading?: "check" | "repair"; result?: LoginCheckResult };

function isPasswordClient(u: { role: string; email: string }): boolean {
  return u.role === "CLIENT" && u.email.toLowerCase().endsWith("@" + CLIENT_LOGIN_EMAIL_DOMAIN);
}

function emailLocalPart(email: string): string {
  const i = email.lastIndexOf("@");
  return i >= 0 ? email.slice(0, i) : email;
}

interface Props {
  users: UserRow[];
  projects: ProjectOption[];
  radarProjects?: RadarProjectOption[];
  orgId: string;
}

const ROLE_OPTIONS = ["ADMIN", "USER", "CLIENT"] as const;
type RoleOption = (typeof ROLE_OPTIONS)[number];

const roleBadge: Record<string, string> = {
  ADMIN: "chip chip-bad",
  USER: "chip chip-info",
  CLIENT: "chip chip-ok",
};

const statusBadge: Record<string, string> = {
  ACTIVE: "chip chip-ok",
  INACTIVE: "chip chip-muted",
  INVITED: "chip chip-warn",
};

export function AdminUsersClient({ users: initialUsers, projects, radarProjects: radarProjectsProp, orgId }: Props) {
  const radarProjects = radarProjectsProp ?? [];
  const [users, setUsers] = useState<UserRow[]>(initialUsers);
  const [showForm, setShowForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Form state
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [role, setRole] = useState<RoleOption>("USER");
  const [selectedProjects, setSelectedProjects] = useState<string[]>([]);
  const [allowArticles, setAllowArticles] = useState(true);
  const [allowRadar, setAllowRadar] = useState(false);
  const [selectedRadarProjects, setSelectedRadarProjects] = useState<string[]>([]);

  // แก้สิทธิ์ Brand Radar ของลูกค้าที่มีอยู่แล้ว
  const [radarEditUserId, setRadarEditUserId] = useState<string | null>(null);
  const [radarEditIds, setRadarEditIds] = useState<string[]>([]);
  const [radarSaving, setRadarSaving] = useState(false);
  const [createdInfo, setCreatedInfo] = useState<{
    username: string; pw: string; isClient: boolean; loginReady: boolean; loginError?: string; googleEmail?: boolean;
  } | null>(null);
  const [showCreatedPw, setShowCreatedPw] = useState(false);

  // Reset password state
  const [resetUserId, setResetUserId] = useState<string | null>(null);
  const [resetPw, setResetPw] = useState("");
  const [showResetPw, setShowResetPw] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [savedPw, setSavedPw] = useState<{ userId: string; pw: string } | null>(null);
  const [showSavedPw, setShowSavedPw] = useState<Record<string, boolean>>({});

  // ผลตรวจ login ต่อ user (key = user id) — ใช้แสดงในแถวของลูกค้าที่ login ด้วย username
  const [loginChecks, setLoginChecks] = useState<Record<string, LoginCheckState>>({});

  function setLoginCheck(userId: string, next: LoginCheckState | null) {
    setLoginChecks((prev) => {
      const copy = { ...prev };
      if (next) copy[userId] = next;
      else delete copy[userId];
      return copy;
    });
  }

  async function runLoginCheck(userId: string, action: "check" | "repair") {
    setLoginChecks((prev) => ({ ...prev, [userId]: { ...prev[userId], loading: action } }));
    try {
      const res = await fetch(`/api/admin/users/${userId}/login-check`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(typeof data?.error === "string" ? data.error : action === "check" ? "ตรวจ login ไม่สำเร็จ" : "ซ่อมไม่สำเร็จ");
        setLoginChecks((prev) => ({ ...prev, [userId]: { result: prev[userId]?.result } }));
        return;
      }
      const result = data as LoginCheckResult;
      setLoginCheck(userId, { result });
      if (action === "repair") {
        if (result.ok) toast.success("ซ่อมแล้ว — login ได้");
        else toast.warning(result.message);
      }
    } catch {
      toast.error(action === "check" ? "ตรวจ login ไม่สำเร็จ" : "ซ่อมไม่สำเร็จ");
      setLoginChecks((prev) => ({ ...prev, [userId]: { result: prev[userId]?.result } }));
    }
  }

  function resetForm() {
    setName("");
    setPassword("");
    setRole("USER");
    setSelectedProjects([]);
    setAllowArticles(true);
    setAllowRadar(false);
    setSelectedRadarProjects([]);
    setShowForm(false);
    setCreatedInfo(null);
  }

  function toggleProject(id: string) {
    setSelectedProjects((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]
    );
  }

  function toggleRadarProject(id: string) {
    setSelectedRadarProjects((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]
    );
  }

  function toggleRadarEdit(id: string) {
    setRadarEditIds((prev) => (prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]));
  }

  async function handleSaveRadarAccess(userId: string) {
    setRadarSaving(true);
    try {
      const res = await fetch(`/api/admin/users/${userId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brandRadarProjectIds: radarEditIds }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof data?.error === "string" ? data.error : "บันทึกสิทธิ์ Brand Radar ไม่สำเร็จ");
      const picked = radarProjects.filter((p) => radarEditIds.includes(p.id));
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, radarProjects: picked } : u)));
      toast.success("บันทึกสิทธิ์ Brand Radar แล้ว");
      setRadarEditUserId(null);
    } catch (err: unknown) {
      toast.error(err instanceof Error && err.message ? err.message : "เกิดข้อผิดพลาด");
    } finally {
      setRadarSaving(false);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !password.trim()) return;
    // Team member typed a full email: they sign in with Google using that address, so it is stored as is
    // (no @mars.local). Only @convertcake.com passes the login rule for the team (src/lib/login-policy.ts).
    const typed = name.trim().toLowerCase().replace(/\s+/g, "");
    const teamEmail = role !== "CLIENT" && typed.includes("@");
    if (teamEmail && !/^[a-z0-9._%+-]+@convertcake\.com$/.test(typed)) {
      toast.error("คนในทีมต้องใช้อีเมล @convertcake.com เต็ม เช่น name@convertcake.com");
      return;
    }
    // ลูกค้า login ด้วย username + รหัสผ่านจริง — username ต้องกลายเป็นอีเมลที่ระบบ login รับได้
    if (role === "CLIENT") {
      if (!/^[a-z0-9._-]+$/.test(name.trim().toLowerCase().replace(/\s+/g, ""))) {
        toast.error("Username ของลูกค้าใช้ได้เฉพาะ a-z 0-9 จุด ขีดกลาง ขีดล่าง");
        return;
      }
      if (password.length < 6) {
        toast.error("รหัสผ่านของลูกค้าต้องยาวอย่างน้อย 6 ตัวอักษร");
        return;
      }
      const articleIds = allowArticles ? selectedProjects : [];
      const radarIds = allowRadar ? selectedRadarProjects : [];
      if (articleIds.length + radarIds.length === 0) {
        toast.error("เลือกอย่างน้อย 1 โปรเจกต์ที่ให้ลูกค้าเห็น");
        return;
      }
    }
    setSubmitting(true);
    try {
      // username@mars.local = อีเมลในระบบของบัญชีที่สร้างจากหน้านี้
      // ลูกค้า (CLIENT) พิมพ์แค่ username + รหัสผ่านที่หน้า login ของลูกค้า (/client-login) — ระบบเติม @mars.local ให้เอง
      const fakeEmail = teamEmail ? typed : `${typed}@mars.local`;
      const res = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: teamEmail ? emailLocalPart(typed) : name.trim(), email: fakeEmail, password, role, projectIds: role === "CLIENT" && !allowArticles ? [] : selectedProjects, brandRadarProjectIds: role === "CLIENT" && allowRadar ? selectedRadarProjects : [], orgId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "เกิดข้อผิดพลาด");
      setUsers((prev) => [data.user, ...prev]);
      const isClient = role === "CLIENT";
      // loginReady มาจากเซิร์ฟเวอร์เฉพาะ CLIENT — false = สร้าง User แล้ว แต่บัญชี login ยังไม่พร้อม
      const loginReady = !isClient || data.loginReady !== false;
      const loginError = typeof data.loginError === "string" ? data.loginError : undefined;
      setCreatedInfo({ username: teamEmail ? typed : name.trim(), pw: password, isClient, loginReady, loginError, googleEmail: teamEmail });
      if (isClient && data.user && isPasswordClient(data.user)) {
        if (data.loginReady === false) {
          setLoginCheck(data.user.id, {
            result: {
              ok: false,
              code: "sync_failed",
              message: "ระบบ login ยังไม่พร้อม: " + (loginError ?? "ไม่ทราบสาเหตุ") + " — กด “ตรวจ login” เพื่อดูว่าพังที่ขั้นไหน",
              username: emailLocalPart(data.user.email),
              // ยังไม่รู้สาเหตุ (เช่น เซิร์ฟเวอร์ไม่มี key) — ซ่อมซ้ำจะพังแบบเดิม ให้ตรวจก่อน ผลตรวจจะบอกเองว่าซ่อมได้หรือไม่
              repairable: false,
            },
          });
        } else if (data.loginReady === true) {
          setLoginCheck(data.user.id, null);
        }
      }
      if (!loginReady) toast.warning(`สร้าง User แล้ว แต่ระบบ login ยังไม่พร้อม${loginError ? `: ${loginError}` : ""}`);
      setShowCreatedPw(false);
      setName("");
      setPassword("");
      setRole("USER");
      setSelectedProjects([]);
      setAllowArticles(true);
      setAllowRadar(false);
      setSelectedRadarProjects([]);
      setShowForm(false);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "เกิดข้อผิดพลาด");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!resetUserId || resetPw.length < 6) return;
    setResetting(true);
    try {
      const res = await fetch(`/api/admin/users/${resetUserId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: resetPw }),
      });
      // CLIENT: เซิร์ฟเวอร์ตั้งรหัสเดียวกันในระบบ login ด้วย — loginReady false = บันทึกแล้วแต่ยัง login ไม่ได้
      const data = await res.json().catch(() => ({}));
      // เซิร์ฟเวอร์บอกเหตุที่ไม่รับรหัส (สั้น/ยาวเกิน) — แสดงตามนั้น ไม่ใช่ข้อความรวม
      if (!res.ok) throw new Error(typeof data?.error === "string" ? data.error : "ไม่สามารถรีเซ็ตรหัสผ่านได้");
      const target = users.find((u) => u.id === resetUserId);
      if (target && isPasswordClient(target)) {
        if (data?.loginReady === false) {
          setLoginCheck(target.id, {
            result: {
              ok: false,
              code: "sync_failed",
              message: "ระบบ login ยังไม่พร้อม: " + (typeof data.loginError === "string" ? data.loginError : "ไม่ทราบสาเหตุ") + " — กด “ตรวจ login” เพื่อดูว่าพังที่ขั้นไหน",
              username: emailLocalPart(target.email),
              repairable: false,
            },
          });
        } else if (data?.loginReady === true) {
          setLoginCheck(target.id, null);
        }
      }
      if (data?.loginReady === false) {
        toast.warning(`บันทึกรหัสผ่านแล้ว แต่ระบบ login ยังไม่พร้อม${typeof data.loginError === "string" ? `: ${data.loginError}` : ""}`);
      } else {
        toast.success("รีเซ็ตรหัสผ่านสำเร็จ");
      }
      setSavedPw({ userId: resetUserId, pw: resetPw });
      setUsers(prev => prev.map(u => u.id === resetUserId ? { ...u, passwordPlain: resetPw } : u));
      setResetUserId(null);
      setResetPw("");
    } catch (err: unknown) {
      toast.error(err instanceof Error && err.message ? err.message : "เกิดข้อผิดพลาด");
    } finally {
      setResetting(false);
    }
  }

  async function handleDelete(userId: string, userName: string) {
    if (!confirm(`ลบ "${userName}" ออกจากระบบ? ไม่สามารถกู้คืนได้`)) return;
    try {
      const res = await fetch(`/api/admin/users/${userId}`, { method: "DELETE" });
      if (!res.ok) throw new Error("ไม่สามารถลบได้");
      setUsers((prev) => prev.filter((u) => u.id !== userId));
      toast.success(`ลบ ${userName} สำเร็จ`);
    } catch {
      toast.error("เกิดข้อผิดพลาด");
    }
  }

  async function handleToggleStatus(userId: string, currentStatus: string) {
    const newStatus = currentStatus === "ACTIVE" ? "INACTIVE" : "ACTIVE";
    try {
      const res = await fetch(`/api/admin/users/${userId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: newStatus }),
      });
      if (!res.ok) throw new Error("ไม่สามารถอัปเดตได้");
      setUsers((prev) =>
        prev.map((u) => (u.id === userId ? { ...u, status: newStatus } : u))
      );
      toast.success(`อัปเดตสถานะเป็น ${newStatus}`);
    } catch {
      toast.error("เกิดข้อผิดพลาด");
    }
  }

  return (
    <div className="space-y-4">
      {/* Header action */}
      <div className="flex justify-end">
        <button
          onClick={() => setShowForm(true)}
          className="flex items-center gap-2 bg-brand-blue text-white text-sm font-medium px-4 py-2 rounded-full hover:bg-brand-deep transition-colors"
        >
          <Plus size={14} /> สร้าง User ใหม่
        </button>
      </div>

      {/* Created summary */}
      {createdInfo && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex items-start justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs font-semibold text-emerald-800">
              {createdInfo.isClient
                ? "สร้าง User สำเร็จ — ส่งลิงก์เข้าสู่ระบบ + Username + รหัสผ่านนี้ให้ลูกค้า"
                : createdInfo.googleEmail
                  ? "สร้าง User สำเร็จ — ให้เจ้าของอีเมลนี้กด “เข้าสู่ระบบด้วย Google” ที่หน้า login"
                  : "สร้าง User สำเร็จ — แจ้งข้อมูลนี้ให้ทีม"}
            </p>
            {createdInfo.isClient && !createdInfo.loginReady && (
              <p className="text-xs font-medium text-amber-700">
                ระบบ login ยังไม่พร้อม{createdInfo.loginError ? `: ${createdInfo.loginError}` : ""} — กดรีเซ็ตรหัสผ่านของ User นี้เพื่อลองใหม่
              </p>
            )}
            <div className="flex flex-wrap items-center gap-3 gap-y-1 mt-2">
              {createdInfo.isClient && (
                <>
                  <div className="min-w-0">
                    <span className="text-[10px] text-emerald-600 font-medium block">ลิงก์เข้าสู่ระบบของลูกค้า</span>
                    <span className="text-sm font-mono font-bold text-brand-navy break-all">{window.location.origin}{CLIENT_LOGIN_PATH}</span>
                  </div>
                  <div className="w-px h-8 bg-emerald-200" />
                </>
              )}
              <div>
                <span className="text-[10px] text-emerald-600 font-medium block">{createdInfo.googleEmail ? "อีเมล (Google)" : "Username"}</span>
                <span className="text-sm font-mono font-bold text-brand-navy">{createdInfo.username}</span>
              </div>
              {!createdInfo.googleEmail && (<>
              <div className="w-px h-8 bg-emerald-200" />
              <div>
                <span className="text-[10px] text-emerald-600 font-medium block">รหัสผ่าน</span>
                <div className="flex items-center gap-1.5">
                  <span className="text-sm font-mono font-bold text-brand-navy">
                    {showCreatedPw ? createdInfo.pw : "••••••••"}
                  </span>
                  <button type="button" onClick={() => setShowCreatedPw(p => !p)}
                    className="text-emerald-500 hover:text-emerald-700">
                    {showCreatedPw ? <EyeOff size={13} /> : <Eye size={13} />}
                  </button>
                </div>
              </div>
              </>)}
            </div>
          </div>
          <button onClick={() => setCreatedInfo(null)} className="text-emerald-400 hover:text-emerald-600 shrink-0">
            <X size={14} />
          </button>
        </div>
      )}

      {/* Create form */}
      {showForm && (
        <div className="glass rounded-3xl p-5 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-brand-navy">สร้าง User ใหม่</h3>
            <button onClick={resetForm} className="text-gray-400 hover:text-gray-600">
              <X size={16} />
            </button>
          </div>
          <form onSubmit={handleCreate} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Username หรืออีเมลทีม (ใช้ login)</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-blue/30"
                placeholder="เช่น name@convertcake.com หรือ clientabc"
                required
                autoFocus
              />
              {role !== "CLIENT" && (
                <p className="mt-1 text-[11px] text-gray-500">
                  คนในทีม: ใส่อีเมล @convertcake.com เต็ม แล้วเข้าด้วย Google ที่หน้า login (รหัสผ่านด้านล่างไม่ได้ใช้ ใส่อะไรก็ได้ 6 ตัวขึ้นไป)
                </p>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">รหัสผ่าน</label>
                <div className="relative">
                  <input
                    type={showPw ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full px-3 py-2 pr-9 text-sm border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-blue/30"
                    placeholder="••••••••"
                    required
                    minLength={6}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw(!showPw)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                  >
                    {showPw ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Role</label>
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value as RoleOption)}
                  className="w-full px-3 py-2 text-sm border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-blue/30"
                >
                  {ROLE_OPTIONS.map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Client permissions */}
            {role === "CLIENT" && (
              <div className="space-y-2">
                <label className="block text-xs font-medium text-gray-600">สิทธิ์ที่ลูกค้าเห็น</label>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setAllowArticles((v) => !v)}
                    className={`text-xs px-3 py-1.5 rounded-full border transition-colors ${
                      allowArticles ? "border-teal-500 bg-teal-50 text-teal-800" : "border-gray-200 text-gray-600 hover:border-gray-300"
                    }`}
                  >
                    รายงานบทความ (SEO SME / Upload Article)
                  </button>
                  <button
                    type="button"
                    onClick={() => setAllowRadar((v) => !v)}
                    className={`text-xs px-3 py-1.5 rounded-full border transition-colors ${
                      allowRadar ? "border-violet-500 bg-violet-50 text-violet-800" : "border-gray-200 text-gray-600 hover:border-gray-300"
                    }`}
                  >
                    Brand Radar
                  </button>
                </div>
              </div>
            )}

            {/* Client project selector */}
            {role === "CLIENT" && allowArticles && projects.length > 0 && (
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-2">
                  เลือก Projects ที่ Client นี้ดูได้
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-40 overflow-y-auto">
                  {projects.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => toggleProject(p.id)}
                      className={`flex items-center gap-2 text-left text-xs px-3 py-2 rounded-lg border transition-colors ${
                        selectedProjects.includes(p.id)
                          ? "border-teal-500 bg-teal-50 text-teal-800"
                          : "border-gray-200 hover:border-gray-300 text-gray-700"
                      }`}
                    >
                      <span className={`w-3.5 h-3.5 rounded flex items-center justify-center shrink-0 ${
                        selectedProjects.includes(p.id) ? "bg-teal-500" : "border border-gray-300"
                      }`}>
                        {selectedProjects.includes(p.id) && <Check size={9} className="text-white" />}
                      </span>
                      <span className="truncate">{p.clientName || p.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {role === "CLIENT" && allowRadar && (
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-2">
                  เลือกโปรเจกต์ Brand Radar ที่ Client นี้ดูได้
                </label>
                {radarProjects.length === 0 ? (
                  <p className="text-xs text-gray-500">ยังไม่มีแบรนด์ใน Brand Radar ให้สร้างแบรนด์ที่หน้า Brand Radar ก่อน</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-40 overflow-y-auto">
                    {radarProjects.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => toggleRadarProject(p.id)}
                        className={`flex items-center gap-2 text-left text-xs px-3 py-2 rounded-lg border transition-colors ${
                          selectedRadarProjects.includes(p.id)
                            ? "border-violet-500 bg-violet-50 text-violet-800"
                            : "border-gray-200 hover:border-gray-300 text-gray-700"
                        }`}
                      >
                        <span className={`w-3.5 h-3.5 rounded flex items-center justify-center shrink-0 ${
                          selectedRadarProjects.includes(p.id) ? "bg-violet-500" : "border border-gray-300"
                        }`}>
                          {selectedRadarProjects.includes(p.id) && <Check size={9} className="text-white" />}
                        </span>
                        <span className="truncate">{p.name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="submit"
                disabled={submitting}
                className="bg-brand-blue text-white text-sm font-medium px-4 py-2 rounded-full hover:bg-brand-deep disabled:opacity-60 transition-colors"
              >
                {submitting ? "กำลังสร้าง..." : "สร้าง User"}
              </button>
              <button
                type="button"
                onClick={resetForm}
                className="text-sm text-gray-600 px-4 py-2 rounded-full hover:bg-gray-100 transition-colors"
              >
                ยกเลิก
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Reset password modal */}
      {resetUserId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="glass-strong rounded-3xl shadow-xl p-6 w-full max-w-sm mx-4">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-semibold text-brand-navy">รีเซ็ตรหัสผ่าน</h3>
              <button onClick={() => { setResetUserId(null); setResetPw(""); }} className="text-gray-400 hover:text-gray-600">
                <X size={16} />
              </button>
            </div>
            <p className="text-xs text-gray-500 mb-4">
              ตั้งรหัสผ่านใหม่ให้ <strong className="text-gray-800">{users.find(u => u.id === resetUserId)?.name}</strong>
            </p>
            <form onSubmit={handleResetPassword} className="space-y-3">
              <div className="relative">
                <input
                  type={showResetPw ? "text" : "password"}
                  value={resetPw}
                  onChange={e => setResetPw(e.target.value)}
                  className="w-full px-3 py-2 pr-9 text-sm border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-blue/30"
                  placeholder="รหัสผ่านใหม่ (อย่างน้อย 6 ตัว)"
                  minLength={6}
                  required
                  autoFocus
                />
                <button type="button" onClick={() => setShowResetPw(p => !p)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                  {showResetPw ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
              <div className="flex gap-2 pt-1">
                <button type="submit" disabled={resetting || resetPw.length < 6}
                  className="bg-brand-blue text-white text-sm font-medium px-4 py-2 rounded-full hover:bg-brand-deep disabled:opacity-60 transition-colors">
                  {resetting ? "กำลังบันทึก..." : "บันทึก"}
                </button>
                <button type="button" onClick={() => { setResetUserId(null); setResetPw(""); }}
                  className="text-sm text-gray-600 px-4 py-2 rounded-full hover:bg-gray-100 transition-colors">
                  ยกเลิก
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Users table */}
      <div className="glass rounded-3xl overflow-x-auto">
        <table className="tbl w-full text-sm min-w-[720px]">
          <thead>
            <tr>
              <th className="text-left text-xs font-medium text-gray-500 px-4 py-3">ชื่อ / Username</th>
              <th className="text-left text-xs font-medium text-gray-500 px-4 py-3">Role</th>
              <th className="text-left text-xs font-medium text-gray-500 px-4 py-3">สถานะ</th>
              <th className="text-left text-xs font-medium text-gray-500 px-4 py-3">Projects (CLIENT)</th>
              <th className="px-4 py-3"></th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className="transition-colors">
                <td className="px-4 py-3">
                  <p className="font-medium text-brand-navy">{u.name || "—"}</p>
                  {u.email && !u.email.endsWith("@mars.local") && (
                    <p className="text-xs text-gray-500">{u.email}</p>
                  )}
                  {isPasswordClient(u) && (
                    <p className="text-xs text-gray-500">
                      ชื่อผู้ใช้สำหรับ login: <span className="font-mono text-gray-700">{emailLocalPart(u.email)}</span>
                      {" · "}เข้าที่ <span className="font-mono text-gray-700">{CLIENT_LOGIN_PATH}</span>
                    </p>
                  )}
                </td>
                <td className="px-4 py-3">
                  <span className={roleBadge[u.role] ?? "chip chip-muted"}>
                    {u.role}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <span className={statusBadge[u.status] ?? "chip chip-muted"}>
                    {u.status}
                  </span>
                </td>
                <td className="px-4 py-3">
                  {u.role === "CLIENT" && u.clientProjects.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {u.clientProjects.map((cp) => (
                        <span key={cp.projectId} className="chip chip-info">
                          {cp.projectName}
                        </span>
                      ))}
                    </div>
                  ) : u.role === "CLIENT" && (u.radarProjects ?? []).length > 0 ? null : (
                    <span className="text-xs text-gray-400">—</span>
                  )}
                  {u.role === "CLIENT" && (u.radarProjects ?? []).length > 0 && (
                    <div className={u.clientProjects.length > 0 ? "mt-1.5" : ""}>
                      <span className="block text-[10px] font-medium text-violet-700 mb-0.5">Brand Radar</span>
                      <div className="flex flex-wrap gap-1">
                        {(u.radarProjects ?? []).map((rp) => (
                          <span key={rp.id} className="chip chip-warn">
                            {rp.name}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  {u.role === "CLIENT" && (
                    radarEditUserId === u.id ? (
                      <div className="mt-2 rounded-lg border border-violet-200 bg-violet-50/50 p-2 space-y-2 max-w-xs">
                        {radarProjects.length === 0 ? (
                          <p className="text-xs text-gray-500">ยังไม่มีแบรนด์ใน Brand Radar ให้สร้างแบรนด์ที่หน้า Brand Radar ก่อน</p>
                        ) : (
                          <div className="space-y-1 max-h-40 overflow-y-auto">
                            {radarProjects.map((p) => (
                              <label key={p.id} className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={radarEditIds.includes(p.id)}
                                  onChange={() => toggleRadarEdit(p.id)}
                                />
                                <span className="truncate">{p.name}</span>
                              </label>
                            ))}
                          </div>
                        )}
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => handleSaveRadarAccess(u.id)}
                            disabled={radarSaving}
                            className="bg-brand-blue text-white text-xs font-medium px-3 py-1 rounded-full hover:bg-brand-deep disabled:opacity-60 transition-colors"
                          >
                            {radarSaving ? "กำลังบันทึก..." : "บันทึก"}
                          </button>
                          <button
                            type="button"
                            onClick={() => setRadarEditUserId(null)}
                            className="text-xs text-gray-600 px-3 py-1 rounded-full hover:bg-gray-100 transition-colors"
                          >
                            ยกเลิก
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => { setRadarEditUserId(u.id); setRadarEditIds((u.radarProjects ?? []).map((r) => r.id)); }}
                        className="mt-1.5 text-xs text-violet-700 hover:text-violet-900 px-2 py-1 -ml-2 rounded hover:bg-violet-50 transition-colors"
                      >
                        แก้สิทธิ์ Brand Radar
                      </button>
                    )
                  )}
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-1 flex-wrap">
                    {/* ดูรหัส — โชว์เฉพาะถ้ามี passwordPlain */}
                    {(u.passwordPlain || savedPw?.userId === u.id) ? (
                      <div className="flex items-center gap-1 bg-gray-100 rounded px-2 py-1">
                        <span className="text-xs font-mono text-gray-700">
                          {showSavedPw[u.id]
                            ? (savedPw?.userId === u.id ? savedPw.pw : u.passwordPlain)
                            : "••••••••"}
                        </span>
                        <button
                          onClick={() => setShowSavedPw(prev => ({ ...prev, [u.id]: !prev[u.id] }))}
                          className="text-gray-400 hover:text-gray-700 ml-0.5"
                          title={showSavedPw[u.id] ? "ซ่อน" : "ดูรหัส"}
                        >
                          {showSavedPw[u.id] ? <EyeOff size={12} /> : <Eye size={12} />}
                        </button>
                      </div>
                    ) : (
                      <span className="text-xs text-gray-300 px-2 py-1">—</span>
                    )}
                    <button
                      onClick={() => { setResetUserId(u.id); setResetPw(""); setShowResetPw(false); }}
                      className="flex items-center gap-1 text-xs text-gray-500 hover:text-gray-800 px-2 py-1 rounded hover:bg-gray-100 transition-colors"
                      title="รีเซ็ตรหัสผ่าน"
                    >
                      <KeyRound size={12} /> รีเซ็ต
                    </button>
                    <button
                      onClick={() => handleToggleStatus(u.id, u.status)}
                      className="text-xs text-gray-500 hover:text-gray-800 px-2 py-1 rounded hover:bg-gray-100 transition-colors"
                    >
                      {u.status === "ACTIVE" ? "ระงับ" : "เปิดใช้"}
                    </button>
                    {isPasswordClient(u) && (
                      <button
                        onClick={() => runLoginCheck(u.id, "check")}
                        disabled={!!loginChecks[u.id]?.loading}
                        className="text-xs text-gray-500 hover:text-gray-800 px-2 py-1 rounded hover:bg-gray-100 disabled:opacity-60 transition-colors"
                      >
                        {loginChecks[u.id]?.loading === "check" ? "กำลังตรวจ…" : "ตรวจ login"}
                      </button>
                    )}
                    {u.role === "CLIENT" && (
                      <button
                        onClick={() => handleDelete(u.id, u.name)}
                        className="flex items-center gap-1 text-xs text-red-400 hover:text-red-600 px-2 py-1 rounded hover:bg-red-50 transition-colors"
                        title="ลบ Client"
                      >
                        <Trash2 size={12} /> ลบ
                      </button>
                    )}
                  </div>
                  {isPasswordClient(u) && loginChecks[u.id]?.result && (() => {
                    const r = loginChecks[u.id].result!;
                    const loading = loginChecks[u.id].loading;
                    return r.ok ? (
                      <div className="mt-1.5">
                        <span className="chip chip-ok">login ได้</span>
                      </div>
                    ) : (
                      <div className="mt-1.5 max-w-xs rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 space-y-1">
                        <p className="text-xs font-medium text-amber-800">{r.message}</p>
                        {r.detail && <p className="text-[10px] text-gray-500 break-words">{r.detail}</p>}
                        {r.repairable && (
                          <button
                            onClick={() => runLoginCheck(u.id, "repair")}
                            disabled={!!loading}
                            className="text-xs font-medium text-amber-800 px-2 py-1 rounded hover:bg-amber-100 disabled:opacity-60 transition-colors"
                          >
                            {loading === "repair" ? "กำลังซ่อม…" : "ซ่อม"}
                          </button>
                        )}
                      </div>
                    );
                  })()}
                </td>
              </tr>
            ))}
            {users.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-sm text-gray-400">
                  ยังไม่มี users
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
