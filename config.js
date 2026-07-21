const CONFIG = {
  SUPABASE_URL: "https://wxdhslmvsyxdqokfkjhm.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_XzZMqp7dDyNqu1CYlZwD-A_R6foX292",

  // Berapa banyak titik data telemetry historis yang ditarik pas load awal
  TELEMETRY_HISTORY_LIMIT: 50,

  // Berapa banyak entri terakhir yang ditarik per jenis check (HR/SpO2/Temp)
  CHECK_LOG_LIMIT: 8,
};

export default CONFIG;
