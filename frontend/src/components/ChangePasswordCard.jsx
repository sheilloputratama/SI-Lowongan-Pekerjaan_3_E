import { useState } from "react";
import { api } from "../api/client.js";
import { Alert, Card, Field, btnPrimary, inputCls } from "./ui.jsx";

export default function ChangePasswordCard() {
  const [form, setForm] = useState({ current_password: "", new_password: "", confirm_password: "" });
  const [errors, setErrors] = useState({});
  const [msg, setMsg] = useState({ type: "", text: "" });
  const [saving, setSaving] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    const errs = {};
    if (!form.current_password) errs.current_password = "Password saat ini wajib diisi";
    if (form.new_password.length < 8) errs.new_password = "Password baru minimal 8 karakter";
    if (form.confirm_password !== form.new_password) errs.confirm_password = "Konfirmasi password tidak sama";
    setErrors(errs);
    if (Object.keys(errs).length) return;

    setSaving(true);
    setMsg({ type: "", text: "" });
    try {
      await api.changePassword({
        current_password: form.current_password,
        new_password: form.new_password,
      });
      setForm({ current_password: "", new_password: "", confirm_password: "" });
      setMsg({ type: "success", text: "Password berhasil diperbarui." });
    } catch (err) {
      setMsg({ type: "error", text: err.message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="p-6 sm:p-8">
      <h3 className="text-lg font-bold text-[#212121] mb-1">Keamanan Akun (Ganti Password)</h3>
      <p className="text-xs text-[#616161] mb-5">
        Gunakan password minimal 8 karakter untuk menjaga keamanan akun Anda.
      </p>

      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Password Saat Ini *" error={errors.current_password}>
          <input
            type="password"
            className={inputCls}
            value={form.current_password}
            onChange={(e) => setForm({ ...form, current_password: e.target.value })}
            autoComplete="current-password"
          />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Password Baru *" error={errors.new_password} hint="Min. 8 karakter">
            <input
              type="password"
              className={inputCls}
              value={form.new_password}
              onChange={(e) => setForm({ ...form, new_password: e.target.value })}
              autoComplete="new-password"
            />
          </Field>
          <Field label="Ulangi Password Baru *" error={errors.confirm_password}>
            <input
              type="password"
              className={inputCls}
              value={form.confirm_password}
              onChange={(e) => setForm({ ...form, confirm_password: e.target.value })}
              autoComplete="new-password"
            />
          </Field>
        </div>

        <Alert type={msg.type}>{msg.text}</Alert>

        <div className="pt-2 flex justify-end">
          <button className={`${btnPrimary} px-6 py-2.5 font-semibold text-sm`} disabled={saving}>
            {saving ? "Menyimpan..." : "Perbarui Password"}
          </button>
        </div>
      </form>
    </Card>
  );
}
