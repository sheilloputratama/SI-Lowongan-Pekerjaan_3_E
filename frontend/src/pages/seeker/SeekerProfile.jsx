import { useState, useEffect } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../../api/client.js";
import { useAuth } from "../../context/AuthContext.jsx";
import { Alert, Card, Empty, Field, PageTitle, ScoreBar, Spinner, TagInput, btnGhost, btnPrimary, inputCls } from "../../components/ui.jsx";
import ChangePasswordCard from "../../components/ChangePasswordCard.jsx";
import { displayName, splitReq } from "../../utils.js";
import CvManager from "./CvManager.jsx";
import Applications from "./Applications.jsx";

export default function SeekerProfile() {
  const { user, refreshUser } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get("tab") || "info";

  const [form, setForm] = useState(null);
  const [errors, setErrors] = useState({});
  const [msg, setMsg] = useState({ type: "", text: "" });
  const [saving, setSaving] = useState(false);
  const [bookmarks, setBookmarks] = useState(null);

  useEffect(() => {
    api.getProfile()
      .then((data) => setForm({ ...data, skillsList: splitReq(data.skills) }))
      .catch((e) => setMsg({ type: "error", text: e.message }));
  }, []);

  useEffect(() => {
    if (activeTab !== "saved") return;
    api.listBookmarks().then(setBookmarks).catch(() => setBookmarks([]));
  }, [activeTab]);

  const setTab = (tab) => {
    setSearchParams({ tab });
  };

  const handleProfileSubmit = async (e) => {
    e.preventDefault();
    if (!form.full_name?.trim()) {
      setErrors({ full_name: "Nama lengkap wajib diisi" });
      return;
    }
    setErrors({});
    setSaving(true);
    setMsg({ type: "", text: "" });
    try {
      await api.updateProfile({
        ...form,
        skills: (form.skillsList || []).join(", "),
      });
      await refreshUser();
      setMsg({ type: "success", text: "Profil Anda berhasil diperbarui." });
    } catch (err) {
      setMsg({ type: "error", text: err.message });
    } finally {
      setSaving(false);
    }
  };

  const removeBookmark = async (jobId) => {
    await api.removeBookmark(jobId);
    setBookmarks((prev) => (prev || []).filter((j) => j.id !== jobId));
  };

  return (
    <div className="space-y-6">
      <PageTitle
        title="Profil & Berkas Saya"
        subtitle="Kelola informasi identitas, berkas CV untuk pencocokan AI, lowongan tersimpan, dan pantau status lamaran."
      />

      {/* RINGKASAN PROFIL BANNER */}
      <Card className="p-6 bg-gradient-to-r from-white via-white to-[#eaf3fc] border border-[#dfe5ec]">
        <div className="flex flex-col sm:flex-row items-center sm:items-start gap-5 text-center sm:text-left">
          <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-full bg-[#1976d2] text-2xl font-bold text-white shadow-sm ring-4 ring-[#eaf3fc]">
            {user ? displayName(user).charAt(0).toUpperCase() : "P"}
          </div>

          <div className="space-y-1.5 flex-1">
            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2.5">
              <h2 className="text-xl font-bold text-[#212121]">{user ? displayName(user) : "Memuat..."}</h2>
              <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                ✓ Akun Pencari Kerja Aktif
              </span>
            </div>
            <p className="text-xs text-[#616161]">
              📧 {user?.email} • 📞 {user?.phone || "Belum ada nomor telepon"}
              {form?.address ? ` • 📍 ${form.address}` : ""}
            </p>
            <p className="text-xs text-[#1976d2] pt-1">
              ✨ Keahlian Anda diekstraksi dan dicocokkan otomatis dari berkas CV yang diunggah.
            </p>
          </div>
        </div>
      </Card>

      {/* TAB NAVIGASI */}
      <div className="flex border-b border-[#dfe5ec] gap-2 overflow-x-auto text-sm font-semibold">
        {[
          { id: "info", icon: "👤", label: "Informasi Pribadi" },
          { id: "cv", icon: "📄", label: "Berkas CV & Pencocokan" },
          { id: "applications", icon: "📋", label: "Riwayat Lamaran" },
          { id: "saved", icon: "★", label: "Lowongan Tersimpan" },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`py-3 px-4 border-b-2 transition flex items-center gap-2 shrink-0 ${
              activeTab === t.id
                ? "border-[#1976d2] text-[#1976d2]"
                : "border-transparent text-[#616161] hover:text-[#212121]"
            }`}
          >
            <span>{t.icon}</span> {t.label}
          </button>
        ))}
      </div>

      {/* TAB CONTENT */}
      {activeTab === "info" && (
        <div className="max-w-2xl space-y-6">
          <Card className="p-6 sm:p-8">
            <h3 className="text-lg font-bold text-[#212121] mb-1">Informasi Akun Pribadi</h3>
            <p className="text-xs text-[#616161] mb-6">
              Data ini melengkapi profil pencari kerja Anda saat melamar ke perusahaan.
            </p>

            {!form ? (
              <Spinner text="Memuat informasi profil..." />
            ) : (
              <form onSubmit={handleProfileSubmit} className="space-y-4" noValidate>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Nama Lengkap *" error={errors.full_name}>
                    <input
                      className={inputCls}
                      value={form.full_name || ""}
                      onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                    />
                  </Field>

                  <Field label="Nomor Telepon">
                    <input
                      className={inputCls}
                      placeholder="08xxxxxxxxxx"
                      value={form.phone || ""}
                      onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    />
                  </Field>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Alamat / Domisili">
                    <input
                      className={inputCls}
                      placeholder="Contoh: Yogyakarta"
                      value={form.address || ""}
                      onChange={(e) => setForm({ ...form, address: e.target.value })}
                    />
                  </Field>

                  <Field label="Pendidikan Terakhir">
                    <input
                      className={inputCls}
                      placeholder="Contoh: S1 Teknik Informatika"
                      value={form.education || ""}
                      onChange={(e) => setForm({ ...form, education: e.target.value })}
                    />
                  </Field>
                </div>

                <Field label="Keahlian Utama" hint="Tekan Enter atau koma untuk menambah keahlian">
                  <TagInput
                    value={form.skillsList || []}
                    onChange={(skillsList) => setForm({ ...form, skillsList })}
                    placeholder="Contoh: React, SQL, Python..."
                  />
                </Field>

                <Field label="Ringkasan Diri">
                  <textarea
                    rows={3}
                    className={inputCls}
                    placeholder="Ceritakan singkat pengalaman, minat karier, dan keunggulan Anda..."
                    value={form.summary || ""}
                    onChange={(e) => setForm({ ...form, summary: e.target.value })}
                  />
                </Field>

                <Field label="Alamat Email (Login)" hint="Email tidak dapat diubah karena digunakan sebagai kredensial login">
                  <input
                    className={`${inputCls} bg-[#f5f5f5] text-[#616161] cursor-not-allowed`}
                    value={form.email || ""}
                    disabled
                    readOnly
                  />
                </Field>

                <Alert type={msg.type}>{msg.text}</Alert>

                <div className="pt-2">
                  <button className={`${btnPrimary} py-2.5 px-6 font-semibold text-sm`} disabled={saving}>
                    {saving ? "Menyimpan Perubahan..." : "Simpan Perubahan"}
                  </button>
                </div>
              </form>
            )}
          </Card>

          <ChangePasswordCard />
        </div>
      )}

      {activeTab === "cv" && (
        <div className="max-w-3xl">
          <CvManager embedded />
        </div>
      )}

      {activeTab === "applications" && (
        <div className="max-w-4xl">
          <Applications embedded />
        </div>
      )}

      {activeTab === "saved" && (
        <div className="max-w-4xl space-y-3">
          {!bookmarks ? (
            <Spinner text="Memuat lowongan tersimpan..." />
          ) : bookmarks.length === 0 ? (
            <Empty>
              Belum ada lowongan tersimpan.{" "}
              <Link to="/jobs" className="text-[#1976d2] font-semibold hover:underline">
                Jelajahi Lowongan
              </Link>
            </Empty>
          ) : (
            bookmarks.map((j) => (
              <Card key={j.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <Link to={`/jobs/${j.id}`} className="font-bold text-base text-[#212121] hover:text-[#1976d2]">
                    {j.title}
                  </Link>
                  <p className="text-xs font-semibold text-[#1976d2]">{j.company_name}</p>
                  <p className="text-xs text-[#616161] mt-1">
                    📍 {j.location} • 🕒 {j.job_type} • 📁 {j.category}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <ScoreBar score={j.match_score} />
                  <button
                    type="button"
                    onClick={() => removeBookmark(j.id)}
                    className={`${btnGhost} text-xs py-1.5 px-3 text-red-600`}
                  >
                    Hapus
                  </button>
                </div>
              </Card>
            ))
          )}
        </div>
      )}
    </div>
  );
}
