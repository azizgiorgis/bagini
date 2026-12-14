# Parola kasası migration

Migration uygulama açılışında çalışmaz. Önce Bagin'i kapatın ve `~/bagin-yedek/bagini-electron.sqlite3` yedeğinin mevcut, okunabilir ve yalnızca kullanıcı tarafından erişilebilir olduğunu kontrol edin.

Yükseltmeyi açıkça başlatmak için:

```bash
npm run vault:migrate
```

Komut canlı profildeki kayıt sayısının değişmediğini doğrular ve işlem öncesinde `~/bagin-yedek/vault-migration-<tarih>/bagini-electron.sqlite3` geri alma kopyası oluşturur. Geri almak için:

```bash
npm run vault:migrate -- --rollback
```

Migration'ın gerçek Electron `safeStorage` ile geçici yedek kopyasında denenmesi için:

```bash
npm run test:electron
```

Bu test üretim profilini değiştirmez. Uygulamada parola kaydetme ve içe aktarma migration tamamlanana kadar kapalı kalır.
