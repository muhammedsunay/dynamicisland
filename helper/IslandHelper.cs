// DynamicIsland yardımcı süreci.
// Electron'un doğrudan erişemediği Windows API'lerini okur ve satır başına bir JSON mesajı olarak stdout'a yazar:
//   {"t":"sys", ...}     tam ekran, ses seviyesi, hoparlör/mikrofon sessiz, kamera/mikrofon kullanımı (yalnızca değişince)
//   {"t":"winrt", ...}   medya oturumu (SMTC), Wi-Fi/Bluetooth, yeni bildirimler, Rahatsız Etmeyin modu (saniyede bir)
//   {"t":"bright","v":N} ekran parlaklığı (Windows olayıyla)
//   {"t":"device","kind":"audio-out|audio-in|camera","name":"..."}  yeni bağlanan cihaz (Windows olayıyla)
//   {"t":"outputs","list":[{"kind":"speaker|headphones|display","id","name","active"}]}  ses çıkışları (yalnızca değişince)
// stdin'den komut alır: vol <0-100> | mute <0|1> | micmute <0|1> | hwnd <tutamaç> | play-pause | next | prev |
//   seek <saniye> | radio <WiFi|Bluetooth> <On|Off> | output <cihaz kimliği> | notif-open <bildirim no>.
//   stdin kapanınca (Electron kapandı) süreç de sonlanır.
// "IslandHelper.exe startup <get|enable|disable>" ise Store sürümünün başlangıç görevini yönetip çıkar.
//
// Derleme: helper\build.ps1 (.NET Framework 4.x C# derleyicisi; C# 5 söz dizimi kullanılır)
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Management;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Microsoft.Win32;
using Windows.ApplicationModel;
using Windows.Devices.Enumeration;
using Windows.Devices.Radios;
using Windows.Media.Devices;
using Windows.Foundation;
using Windows.Media.Control;
using Windows.Storage.Streams;
using Windows.UI.Notifications;
using Windows.UI.Notifications.Management;

namespace DynamicIsland
{
    // ===== Core Audio (hoparlör ve mikrofon) =====
    [Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioEndpointVolume
    {
        int f(); int g(); int h(); int i();
        // PreserveSig: hata kodu istisna yerine dönüş değeri olarak gelir (çağıranlar kodu kendisi denetler)
        [PreserveSig] int SetMasterVolumeLevelScalar(float fLevel, Guid pguidEventContext);
        int j();
        [PreserveSig] int GetMasterVolumeLevelScalar(out float pfLevel);
        int k(); int l(); int m(); int n();
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, Guid pguidEventContext);
        [PreserveSig] int GetMute(out bool pbMute);
    }

    [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDevice
    {
        [PreserveSig] int Activate(ref Guid id, int clsCtx, IntPtr activationParams, out IAudioEndpointVolume aev);
        [PreserveSig] int OpenPropertyStore(int access, out IPropertyStore store);
        [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
    }

    [Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceCollection { [PreserveSig] int GetCount(out uint count); [PreserveSig] int Item(uint index, out IMMDevice device); }

    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    struct PropertyKey { public Guid FormatId; public int PropertyId; public PropertyKey(string id, int pid) { FormatId = new Guid(id); PropertyId = pid; } }

    [StructLayout(LayoutKind.Sequential)]
    struct PropVariant { public ushort Type; ushort r1, r2, r3; public IntPtr Value; IntPtr value2; }

    [Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IPropertyStore { int GetCount(out int count); int GetAt(int index, out PropertyKey key); [PreserveSig] int GetValue(ref PropertyKey key, out PropVariant value); }

    // Varsayılan ses çıkışını değiştirir. Windows'un belgelenmemiş ama Windows 7'den beri değişmeyen arayüzüdür
    // (ses çıkışı değiştiren diğer uygulamalar da bunu kullanır). Çalışmazsa yalnızca bu özellik etkisiz kalır.
    [Guid("F8679F50-850A-41CF-9C72-430F290290C8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IPolicyConfig
    {
        int a(); int b(); int c(); int d(); int e(); int f(); int g(); int h(); int i(); int j();
        [PreserveSig] int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string deviceId, int role);
    }

    [ComImport, Guid("870AF99C-171D-4F9E-AF0D-E63DF40C2BC9")]
    class PolicyConfigComObject { }

    [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceEnumerator
    {
        [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IMMDeviceCollection devices);
        [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice endpoint);
    }

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    class MMDeviceEnumeratorComObject { }

    static class Audio
    {
        // flow: 0 = hoparlör, 1 = mikrofon. Bağlantı 3 sn önbellekte tutulur (varsayılan cihaz değişirse yenilenir).
        static readonly IAudioEndpointVolume[] cached = new IAudioEndpointVolume[2];
        static readonly DateTime[] cachedAt = new DateTime[2];
        static readonly DateTime[] failedAt = new DateTime[2];   // cihaz yoksa 3 sn boyunca yeniden aranmaz

        static IAudioEndpointVolume Endpoint(int flow)
        {
            var endpoint = cached[flow];
            if (endpoint != null && (DateTime.UtcNow - cachedAt[flow]).TotalSeconds < 3) return endpoint;
            if ((DateTime.UtcNow - failedAt[flow]).TotalSeconds < 3) return null;
            var enumerator = (IMMDeviceEnumerator)new MMDeviceEnumeratorComObject();
            IMMDevice device;
            var id = typeof(IAudioEndpointVolume).GUID;
            if (enumerator.GetDefaultAudioEndpoint(flow, 1, out device) < 0 || device == null ||
                device.Activate(ref id, 23, IntPtr.Zero, out endpoint) < 0 || endpoint == null)
            {
                cached[flow] = null;
                failedAt[flow] = DateTime.UtcNow;
                return null;
            }
            Release(device); Release(enumerator);
            cached[flow] = endpoint;
            cachedAt[flow] = DateTime.UtcNow;
            return endpoint;
        }

        // Sürekli yinelenen sorgularda COM nesneleri çöp toplayıcıyı beklemeden bırakılır
        static void Release(object com) { if (com != null) Marshal.ReleaseComObject(com); }

        static bool Ok(int flow, int hr)
        {
            if (hr < 0) cached[flow] = null;   // cihaz kaybolmuş olabilir; sonraki çağrıda yeniden bağlanılır
            return hr >= 0;
        }

        // Cihaz yoksa -1 / null döner
        public static int GetVolume() { float v; var e = Endpoint(0); return e != null && Ok(0, e.GetMasterVolumeLevelScalar(out v)) ? (int)Math.Round(v * 100) : -1; }
        public static void SetVolume(int v) { var e = Endpoint(0); if (e != null) Ok(0, e.SetMasterVolumeLevelScalar(Math.Max(0, Math.Min(100, v)) / 100f, Guid.Empty)); }
        public static bool? GetMute(int flow) { bool m; var e = Endpoint(flow); return e != null && Ok(flow, e.GetMute(out m)) ? m : (bool?)null; }
        public static void SetMute(int flow, bool m) { var e = Endpoint(flow); if (e != null) Ok(flow, e.SetMute(m, Guid.Empty)); }

        [DllImport("ole32.dll")] static extern int PropVariantClear(ref PropVariant value);

        // Etkin ses çıkışları: [{"id":..,"name":..,"active":..}]
        public static string OutputsJson()
        {
            var enumerator = (IMMDeviceEnumerator)new MMDeviceEnumeratorComObject();
            IMMDeviceCollection devices;
            Marshal.ThrowExceptionForHR(enumerator.EnumAudioEndpoints(0, 1 /* ACTIVE */, out devices));
            string defaultId = null;
            IMMDevice current;
            if (enumerator.GetDefaultAudioEndpoint(0, 1, out current) >= 0 && current != null) current.GetId(out defaultId);

            uint count;
            Marshal.ThrowExceptionForHR(devices.GetCount(out count));
            var items = new List<string>();
            for (uint i = 0; i < count; i++)
            {
                IMMDevice device; string id; IPropertyStore store;
                if (devices.Item(i, out device) < 0) continue;
                if (device.GetId(out id) < 0 || device.OpenPropertyStore(0, out store) < 0) { Release(device); continue; }
                var key = new PropertyKey("A45C254E-DF1C-4EFD-8020-67D146A850E0", 14);   // PKEY_Device_FriendlyName
                PropVariant value;
                if (store.GetValue(ref key, out value) < 0) { Release(store); Release(device); continue; }
                string name = value.Type == 31 /* VT_LPWSTR */ ? Marshal.PtrToStringUni(value.Value) : "";
                PropVariantClear(ref value);

                // Cihaz türü (EndpointFormFactor): 3 kulaklık, 5 mikrofonlu kulaklık, 8-9 dijital/ekran, diğerleri hoparlör
                string kind = "speaker";
                key = new PropertyKey("1DA5D803-D492-4EDD-8C23-E0C0FFEE7F0E", 0);   // PKEY_AudioEndpoint_FormFactor
                if (store.GetValue(ref key, out value) >= 0)
                {
                    int form = value.Type == 19 /* VT_UI4 */ ? (int)(value.Value.ToInt64() & 0xFFFFFFFF) : -1;
                    PropVariantClear(ref value);
                    if (form == 3 || form == 5) kind = "headphones";
                    else if (form == 8 || form == 9) kind = "display";
                }
                items.Add("{\"kind\":" + Json.Str(kind) + ",\"id\":" + Json.Str(id) + ",\"name\":" + Json.Str(name) + ",\"active\":" + Json.Bool(id == defaultId) + "}");
                Release(store); Release(device);
            }
            Release(current); Release(devices); Release(enumerator);
            return "[" + string.Join(",", items) + "]";
        }

        // Çıkışı üç rol için de değiştirir (genel, multimedya, iletişim)
        public static void SetOutput(string id)
        {
            var policy = (IPolicyConfig)new PolicyConfigComObject();
            for (int role = 0; role < 3; role++) Marshal.ThrowExceptionForHR(policy.SetDefaultEndpoint(id, role));
            cached[0] = null;
            failedAt[0] = DateTime.MinValue;
        }
    }

    // ===== Bildirimi gönderen uygulamayı açma =====
    [Guid("7E9FB0D3-919F-4307-AB2E-9B1860310C93"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItem2
    {
        // IShellItem
        int a(); int b(); int c(); int d(); int e();
        // IShellItem2
        int f(); int g(); int h(); int i(); int j(); int k(); int l(); int m(); int n();
        [PreserveSig] int GetString(ref PropertyKey key, [MarshalAs(UnmanagedType.LPWStr)] out string value);
    }

    static class Apps
    {
        delegate bool EnumProc(IntPtr hWnd, IntPtr param);
        [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc callback, IntPtr param);
        [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hWnd);
        [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hWnd);
        [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr hWnd);
        [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hWnd, uint command);
        [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hWnd, int command);
        [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
        [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hWnd, int attribute, out int value, int size);
        [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint processId);
        [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr process, uint flags, StringBuilder path, ref int size);
        [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern int SHCreateItemFromParsingName(string path, IntPtr bindContext, ref Guid id, out IShellItem2 item);

        static IShellItem2 Find(string appId)
        {
            if (string.IsNullOrEmpty(appId) || appId.IndexOf('"') >= 0) return null;
            var id = typeof(IShellItem2).GUID;
            IShellItem2 item;
            return SHCreateItemFromParsingName("shell:AppsFolder\\" + appId, IntPtr.Zero, ref id, out item) >= 0 ? item : null;
        }

        // Uygulama Başlat menüsünde kayıtlı mı? (Kayıtlı olmayan kimlikler, ör. sistem uyarıları, açılamaz)
        public static bool CanOpen(string appId) { try { return Find(appId) != null; } catch { return false; } }

        // Açık penceresi varsa öne getirir, yoksa uygulamayı başlatır
        public static void Open(string appId)
        {
            var item = Find(appId);
            if (item == null) return;
            string target;
            var key = new PropertyKey("B9B4B3FC-2B51-4A42-B5D8-324146AFCF25", 2);   // PKEY_Link_TargetParsingPath
            if (item.GetString(ref key, out target) >= 0 && !string.IsNullOrEmpty(target))
            {
                IntPtr window = FindWindowOf(target);
                if (window != IntPtr.Zero)
                {
                    if (IsIconic(window)) ShowWindow(window, 9 /* SW_RESTORE */);
                    if (SetForegroundWindow(window)) return;
                }
            }
            var explorer = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe");
            using (Process.Start(explorer, "\"shell:AppsFolder\\" + appId + "\"")) { }
        }

        public static IntPtr FindWindowOf(string exePath)
        {
            IntPtr found = IntPtr.Zero;
            EnumWindows(delegate(IntPtr hWnd, IntPtr param)
            {
                if (!IsWindowVisible(hWnd) || GetWindowTextLength(hWnd) == 0 || GetWindow(hWnd, 4 /* GW_OWNER */) != IntPtr.Zero) return true;
                int cloaked;
                if (DwmGetWindowAttribute(hWnd, 14 /* DWMWA_CLOAKED */, out cloaked, 4) == 0 && cloaked != 0) return true;
                uint pid;
                Native.GetWindowThreadProcessId(hWnd, out pid);
                if (!string.Equals(ProcessPath(pid), exePath, StringComparison.OrdinalIgnoreCase)) return true;
                found = hWnd;
                return false;
            }, IntPtr.Zero);
            return found;
        }

        static string ProcessPath(uint pid)
        {
            IntPtr process = OpenProcess(0x1000 /* QUERY_LIMITED_INFORMATION */, false, pid);
            if (process == IntPtr.Zero) return "";
            try
            {
                var path = new StringBuilder(1024);
                int size = path.Capacity;
                return QueryFullProcessImageName(process, 0, path, ref size) ? path.ToString() : "";
            }
            finally { CloseHandle(process); }
        }
    }

    // ===== Win32 =====
    static class Native
    {
        [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
        [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags; }

        [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
        [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
        [StructLayout(LayoutKind.Sequential)] public struct POWERSTATUS { public byte ACLine, BatteryFlag, BatteryPercent, Reserved; public int LifeTime, FullLifeTime; }
        [DllImport("kernel32.dll")] public static extern bool GetSystemPowerStatus(out POWERSTATUS status);
        [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
        [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
        [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hWnd);
        [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int index);
        [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr hWnd, uint flags);
        [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO info);
        [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
        [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
        [DllImport("advapi32.dll")] public static extern int RegNotifyChangeKeyValue(IntPtr hKey, bool watchSubtree, uint notifyFilter, IntPtr hEvent, bool asynchronous);
    }

    // ===== Basit JSON yazıcı =====
    static class Json
    {
        public static string Str(string s)
        {
            if (s == null) return "null";
            var sb = new StringBuilder(s.Length + 2);
            sb.Append('"');
            foreach (char c in s)
            {
                switch (c)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 0x20 || (int)c == 0x2028 || (int)c == 0x2029) sb.Append("\\u").Append(((int)c).ToString("x4"));
                        else sb.Append(c);
                        break;
                }
            }
            return sb.Append('"').ToString();
        }
        public static string Bool(bool b) { return b ? "true" : "false"; }
        public static string NBool(bool? b) { return b.HasValue ? Bool(b.Value) : "null"; }
        public static string Num(double d) { return d.ToString("0.#", CultureInfo.InvariantCulture); }
    }

    static class Program
    {
        static readonly object outputLock = new object();
        static Stream output;
        static volatile bool hasIslandWindow;
        static IntPtr islandHwnd = IntPtr.Zero;
        static GlobalSystemMediaTransportControlsSessionManager mediaManager;
        static IReadOnlyList<Radio> radios = new List<Radio>();
        static ManagementEventWatcher brightnessWatcher;

        static void Emit(string json)
        {
            var bytes = Encoding.UTF8.GetBytes(json + "\n");
            lock (outputLock) { output.Write(bytes, 0, bytes.Length); output.Flush(); }
        }

        // WinRT işlemini bekler (System.Runtime.WindowsRuntime'a, dolayısıyla Windows SDK'ya ihtiyaç duymadan)
        static T Await<T>(IAsyncOperation<T> operation)
        {
            var done = new ManualResetEvent(false);
            operation.Completed = delegate { done.Set(); };
            if (!done.WaitOne(10000)) { try { operation.Cancel(); } catch { } throw new TimeoutException(); }
            done.Close();   // zaman aşımında kapatılmaz: geç gelen Completed kapalı tutamaca dokunurdu
            return operation.GetResults();
        }

        [MTAThread]
        static int Main(string[] args)
        {
            // Monitör koordinatları her DPI'da gerçek piksel olsun (tam ekran algılaması için)
            try { Native.SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { try { Native.SetProcessDPIAware(); } catch { } }

            if (args.Length == 2 && args[0] == "startup") return StartupCommand(args[1]);

            output = Console.OpenStandardOutput();
            StartThread(PrivacyWatcher);
            StartThread(SystemLoop);
            StartThread(WinrtLoop);
            StartThread(StartBrightnessWatcher);
            StartThread(StartDeviceWatchers);

            var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
            string line;
            while ((line = input.ReadLine()) != null)
            {
                try { HandleCommand(line.Trim()); } catch { }
            }
            return 0;
        }

        static void StartThread(ThreadStart body)
        {
            var thread = new Thread(body);
            thread.IsBackground = true;
            thread.Start();
        }

        // ===== Komutlar =====
        static void HandleCommand(string line)
        {
            var p = line.Split(' ');
            switch (p[0])
            {
                case "vol": Audio.SetVolume(int.Parse(p[1], CultureInfo.InvariantCulture)); break;
                case "mute": Audio.SetMute(0, p[1] == "1"); break;
                case "micmute": Audio.SetMute(1, p[1] == "1"); break;
                case "hwnd":
                    islandHwnd = new IntPtr(long.Parse(p[1], CultureInfo.InvariantCulture));
                    hasIslandWindow = true;
                    break;
                case "output": Audio.SetOutput(p[1]); EmitOutputs(); break;
                case "notif-open":
                    string appId;
                    lock (notificationApps) if (!notificationApps.TryGetValue(uint.Parse(p[1], CultureInfo.InvariantCulture), out appId)) return;
                    Apps.Open(appId);
                    break;
                case "radio":
                    if (p.Length < 3) return;
                    var state = p[2] == "On" ? RadioState.On : RadioState.Off;
                    foreach (var radio in radios)
                    {
                        if (radio.Kind.ToString() != p[1]) continue;
                        var target = radio;
                        RunLater(delegate { Await(target.SetStateAsync(state)); });
                    }
                    break;
                case "play-pause":
                case "next":
                case "prev":
                case "seek":
                    var session = mediaManager != null ? mediaManager.GetCurrentSession() : null;
                    if (session == null) return;
                    if (p[0] == "play-pause") RunLater(delegate { Await(session.TryTogglePlayPauseAsync()); });
                    else if (p[0] == "next") RunLater(delegate { Await(session.TrySkipNextAsync()); });
                    else if (p[0] == "prev") RunLater(delegate { Await(session.TrySkipPreviousAsync()); });
                    else
                    {
                        long ticks = (long)(double.Parse(p[1], CultureInfo.InvariantCulture) * 10000000);
                        RunLater(delegate { Await(session.TryChangePlaybackPositionAsync(ticks)); });
                    }
                    break;
            }
        }

        // Yanıt vermeyen bir müzik uygulaması ses komutlarını ve kapanışı bekletmesin diye ayrı iş parçacığında çalışır
        static void RunLater(ThreadStart work)
        {
            ThreadPool.QueueUserWorkItem(delegate { try { work(); } catch { } });
        }

        // Son bildirimlerin uygulama kimlikleri (bildirime tıklanınca uygulamayı açmak için)
        static readonly Dictionary<uint, string> notificationApps = new Dictionary<uint, string>();

        static readonly object outputsLock = new object();
        static string lastOutputs;

        static void EmitOutputs()
        {
            lock (outputsLock)
            {
                string list = Audio.OutputsJson();
                if (list == lastOutputs) return;
                lastOutputs = list;
                Emit("{\"t\":\"outputs\",\"list\":" + list + "}");
            }
        }

        // ===== Sistem durumu (~150 ms) =====
        static readonly string[] fullscreenExclusions = { "explorer", "electron", "searchhost", "shellexperiencehost", "startmenuexperiencehost", "dynamicisland" };
        static readonly Dictionary<uint, string> processNames = new Dictionary<uint, string>();

        // Kamera/mikrofon kullanımı; kayıt defteri değiştikçe PrivacyWatcher günceller
        static volatile bool micInUse, camInUse;

        static void SystemLoop()
        {
            string last = null;
            for (int tick = 0; ; tick++)
            {
                try
                {
                    bool fullscreen = IsFullscreenOnIslandMonitor();
                    string vol = "-1", muted = "null", micMuted = "null";
                    try { vol = Audio.GetVolume().ToString(CultureInfo.InvariantCulture); muted = Json.NBool(Audio.GetMute(0)); } catch { }
                    try { micMuted = Json.NBool(Audio.GetMute(1)); } catch { }
                    Native.POWERSTATUS power;
                    bool battery = !Native.GetSystemPowerStatus(out power) || (power.BatteryFlag & 128) == 0 || power.BatteryFlag == 255;

                    string json = "{\"t\":\"sys\",\"mic\":" + Json.Bool(micInUse) + ",\"cam\":" + Json.Bool(camInUse) +
                                  ",\"fs\":" + Json.Bool(fullscreen) + ",\"vol\":" + vol + ",\"muted\":" + muted + ",\"micMuted\":" + micMuted + ",\"battery\":" + Json.Bool(battery) + "}";
                    if (json != last) { last = json; Emit(json); }
                }
                catch { }
                Thread.Sleep(150);
            }
        }

        static IntPtr lastFullscreen = IntPtr.Zero;

        static bool IsFullscreenOnIslandMonitor()
        {
            IntPtr fg = Native.GetForegroundWindow();
            if (IsFullscreen(fg)) { lastFullscreen = fg; return true; }
            // Diğer monitördeki bir pencereye geçilince adanın monitöründeki tam ekran video/oyun hâlâ duruyor olabilir
            if (lastFullscreen != IntPtr.Zero && hasIslandWindow && fg != IntPtr.Zero &&
                Native.MonitorFromWindow(fg, 2) != Native.MonitorFromWindow(islandHwnd, 2) &&
                Native.IsWindowVisible(lastFullscreen) && !Native.IsIconic(lastFullscreen) && IsFullscreen(lastFullscreen)) return true;
            lastFullscreen = IntPtr.Zero;
            return false;
        }

        public static bool IsFullscreen(IntPtr fg)
        {
            if (fg == IntPtr.Zero) return false;
            IntPtr monitor = Native.MonitorFromWindow(fg, 2);
            if (hasIslandWindow && Native.MonitorFromWindow(islandHwnd, 2) != monitor) return false;

            Native.RECT r;
            var info = new Native.MONITORINFO();
            info.cbSize = Marshal.SizeOf(typeof(Native.MONITORINFO));
            if (!Native.GetWindowRect(fg, out r) || !Native.GetMonitorInfo(monitor, ref info)) return false;
            var m = info.rcMonitor;
            if (r.Left > m.Left || r.Top > m.Top || r.Right < m.Right || r.Bottom < m.Bottom) return false;

            // Görev çubuğu otomatik gizleniyorsa ekranı kaplayan (büyütülmüş) sıradan pencereler de monitörü doldurur.
            // Bunların kalın çerçevesi vardır ve monitörün dışına taşar; gerçek tam ekran pencereler ise taşmaz.
            const int GWL_STYLE = -16, WS_THICKFRAME = 0x40000;
            if (Native.IsZoomed(fg) && (Native.GetWindowLong(fg, GWL_STYLE) & WS_THICKFRAME) != 0 && (r.Left < m.Left || r.Top < m.Top)) return false;

            uint pid;
            Native.GetWindowThreadProcessId(fg, out pid);
            string name;
            if (!processNames.TryGetValue(pid, out name))
            {
                try { name = Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant(); } catch { name = ""; }
                if (processNames.Count > 256) processNames.Clear();
                processNames[pid] = name;
            }
            foreach (var excluded in fullscreenExclusions) if (name.Contains(excluded)) return false;
            return true;
        }

        // Gizlilik kayıtları değiştiğinde (bir uygulama kamera/mikrofonu açtı ya da kapattı) yeniden taranır.
        // Sürekli sorgulama yerine Windows'un kayıt defteri değişiklik bildirimi beklenir.
        static void PrivacyWatcher()
        {
            const string storePath = @"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore";
            using (var store = Registry.CurrentUser.OpenSubKey(storePath))
            using (var changed = new AutoResetEvent(false))
            {
                while (true)
                {
                    // Bildirim taramadan önce kurulur ki tarama sırasındaki değişiklik kaçmasın
                    bool watching = store != null && Native.RegNotifyChangeKeyValue(store.Handle.DangerousGetHandle(), true, 0x4 /* LAST_SET */, changed.SafeWaitHandle.DangerousGetHandle(), true) == 0;
                    try { micInUse = CapabilityInUse("microphone"); camInUse = CapabilityInUse("webcam"); } catch { }
                    if (!watching)
                    {
                        Thread.Sleep(2000);   // bildirim kurulamazsa yavaş sorgulamaya düş
                        continue;
                    }
                    changed.WaitOne();
                    Thread.Sleep(150);        // art arda gelen yazmaları tek taramada topla
                }
            }
        }

        // Kamera/mikrofonu şu an kullanan bir uygulama var mı? (Windows'un gizlilik kayıtları; NonPackaged altı dahil)
        static bool CapabilityInUse(string capability)
        {
            using (var root = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\" + capability))
            {
                return root != null && AnyKeyInUse(root, 0);
            }
        }

        static bool AnyKeyInUse(RegistryKey key, int depth)
        {
            foreach (var name in key.GetSubKeyNames())
            {
                using (var sub = key.OpenSubKey(name))
                {
                    if (sub == null) continue;
                    object start = sub.GetValue("LastUsedTimeStart"), stop = sub.GetValue("LastUsedTimeStop");
                    if (start is long && (long)start > 0 && stop is long && (long)stop == 0) return true;
                    if (depth == 0 && AnyKeyInUse(sub, 1)) return true;
                }
            }
            return false;
        }

        // ===== Parlaklık (dizüstü ekranlar; masaüstü monitörlerde sessizce devre dışı) =====
        static void StartBrightnessWatcher()
        {
            try
            {
                using (var searcher = new ManagementObjectSearcher(@"root\WMI", "SELECT CurrentBrightness FROM WmiMonitorBrightness"))
                {
                    foreach (ManagementObject item in searcher.Get())
                    {
                        Emit("{\"t\":\"bright\",\"v\":" + Convert.ToInt32(item["CurrentBrightness"], CultureInfo.InvariantCulture) + "}");
                        break;
                    }
                }
                brightnessWatcher = new ManagementEventWatcher(new ManagementScope(@"root\WMI"), new EventQuery("SELECT * FROM WmiMonitorBrightnessEvent"));
                brightnessWatcher.EventArrived += delegate(object sender, EventArrivedEventArgs e)
                {
                    try { Emit("{\"t\":\"bright\",\"v\":" + Convert.ToInt32(e.NewEvent["Brightness"], CultureInfo.InvariantCulture) + "}"); } catch { }
                };
                brightnessWatcher.Start();
            }
            catch { }
        }

        // ===== Cihaz bağlandı (kulaklık, mikrofon, kamera) =====
        // Windows olaylarıyla izlenir. Seçiciler yalnızca etkin cihazları kapsadığından, ilk listeleme bittikten
        // sonra gelen her "Added" olayı yeni bağlanan (ya da yeniden etkinleşen, ör. Bluetooth kulaklık) bir cihazdır.
        static readonly List<DeviceWatcher> deviceWatchers = new List<DeviceWatcher>();

        static void StartDeviceWatchers()
        {
            try { WatchDevices(DeviceInformation.CreateWatcher(MediaDevice.GetAudioRenderSelector()), "audio-out"); } catch { }
            try { WatchDevices(DeviceInformation.CreateWatcher(MediaDevice.GetAudioCaptureSelector()), "audio-in"); } catch { }
            try { WatchDevices(DeviceInformation.CreateWatcher(DeviceClass.VideoCapture), "camera"); } catch { }
        }

        static void WatchDevices(DeviceWatcher watcher, string kind)
        {
            bool enumerated = false;
            watcher.Added += delegate(DeviceWatcher sender, DeviceInformation info)
            {
                if (enumerated) Emit("{\"t\":\"device\",\"kind\":" + Json.Str(kind) + ",\"name\":" + Json.Str(info.Name) + "}");
            };
            watcher.Updated += delegate(DeviceWatcher sender, DeviceInformationUpdate update) { };
            watcher.Removed += delegate(DeviceWatcher sender, DeviceInformationUpdate update) { };
            watcher.EnumerationCompleted += delegate(DeviceWatcher sender, object args) { enumerated = true; };
            deviceWatchers.Add(watcher);
            watcher.Start();
        }

        // ===== Medya, radyolar ve bildirimler (saniyede bir) =====
        static void WinrtLoop()
        {
            try { mediaManager = Await(GlobalSystemMediaTransportControlsSessionManager.RequestAsync()); } catch { }
            try { Await(Radio.RequestAccessAsync()); } catch { }

            UserNotificationListener listener = null;
            string notifAccess = "Unavailable";
            try
            {
                listener = UserNotificationListener.Current;
                notifAccess = Await(listener.RequestAccessAsync()).ToString();
            }
            catch { }

            var seenNotifications = new HashSet<uint>();
            bool notificationsPrimed = false;
            string lastTrackKey = "";
            bool thumbDone = false;
            int thumbTries = 0;

            for (int tick = 0; ; tick++)
            {
                // --- Ses çıkışları ---
                if (tick % 2 == 0) try { EmitOutputs(); } catch { }

                // --- Wi-Fi / Bluetooth ---
                string radiosJson = "{\"wifi\":null,\"bt\":null}";
                try
                {
                    if (tick % 5 == 0) radios = Await(Radio.GetRadiosAsync());
                    bool? wifi = null, bt = null;
                    foreach (var radio in radios)
                    {
                        if (radio.Kind == RadioKind.WiFi) wifi = radio.State == RadioState.On;
                        else if (radio.Kind == RadioKind.Bluetooth) bt = radio.State == RadioState.On;
                    }
                    radiosJson = "{\"wifi\":" + Json.NBool(wifi) + ",\"bt\":" + Json.NBool(bt) + "}";
                }
                catch { radios = new List<Radio>(); }

                // --- Rahatsız Etmeyin / odak modu ---
                string notifMode = "Unrestricted";
                try { notifMode = ToastNotificationManager.GetDefault().NotificationMode.ToString(); } catch { }

                // İzin Windows ayarlarından sonradan verilmiş ya da kaldırılmış olabilir
                if (listener != null && tick % 10 == 9) try { notifAccess = listener.GetAccessStatus().ToString(); } catch { }

                // --- Yeni bildirimler (ilk turda var olanlar yalnızca "görüldü" sayılır) ---
                var notifs = new List<string>();
                if (listener != null && notifAccess == "Allowed")
                {
                    try
                    {
                        var current = new HashSet<uint>();
                        foreach (var n in Await(listener.GetNotificationsAsync(NotificationKinds.Toast)))
                        {
                            current.Add(n.Id);
                            if (!notificationsPrimed || seenNotifications.Contains(n.Id)) continue;
                            try
                            {
                                var texts = new List<string>();
                                var binding = n.Notification.Visual.GetBinding(KnownNotificationBindings.ToastGeneric);
                                if (binding != null)
                                    foreach (var element in binding.GetTextElements())
                                        if (!string.IsNullOrEmpty(element.Text)) texts.Add(element.Text);
                                string appName = "";
                                try { appName = n.AppInfo.DisplayInfo.DisplayName; } catch { }
                                bool canOpen = false;
                                try
                                {
                                    string appId = n.AppInfo.AppUserModelId;
                                    canOpen = Apps.CanOpen(appId);
                                    if (canOpen) lock (notificationApps)
                                    {
                                        if (notificationApps.Count > 100) notificationApps.Clear();
                                        notificationApps[n.Id] = appId;
                                    }
                                }
                                catch { }
                                string title = texts.Count > 0 ? texts[0] : "";
                                string body = texts.Count > 1 ? string.Join(" ", texts.GetRange(1, texts.Count - 1)) : "";
                                notifs.Add("{\"id\":" + n.Id.ToString(CultureInfo.InvariantCulture) + ",\"canOpen\":" + Json.Bool(canOpen) + ",\"app\":" + Json.Str(appName) + ",\"title\":" + Json.Str(title) + ",\"body\":" + Json.Str(body) + "}");
                            }
                            catch { }
                        }
                        seenNotifications = current;
                        notificationsPrimed = true;
                    }
                    catch { }
                }

                // --- Medya oturumu ---
                string mediaJson = "null";
                try
                {
                    if (mediaManager == null && tick % 10 == 0) mediaManager = Await(GlobalSystemMediaTransportControlsSessionManager.RequestAsync());
                    var session = mediaManager != null ? mediaManager.GetCurrentSession() : null;
                    if (session != null)
                    {
                        var props = Await(session.TryGetMediaPropertiesAsync());
                        var timeline = session.GetTimelineProperties();
                        bool playing = session.GetPlaybackInfo().PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing;
                        double position = timeline.Position.TotalSeconds, duration = timeline.EndTime.TotalSeconds;
                        if (playing && duration > 0 && timeline.LastUpdatedTime.Year > 2000)
                        {
                            position += (DateTimeOffset.Now - timeline.LastUpdatedTime).TotalSeconds;
                            if (position > duration) position = duration;
                        }

                        // Kapak her parça için bir kez gönderilir; uygulama vermezse "none" (Electron iTunes'ta arar)
                        string thumb = "";
                        string key = props.Title + "|" + props.Artist;
                        if (key != lastTrackKey) { lastTrackKey = key; thumbDone = false; thumbTries = 0; }
                        if (!thumbDone)
                        {
                            thumbTries++;
                            if (props.Thumbnail != null)
                            {
                                try
                                {
                                    byte[] bytes = ReadAll(props.Thumbnail);
                                    if (bytes.Length > 0)
                                    {
                                        string mime = bytes.Length > 1 && bytes[0] == 0xFF && bytes[1] == 0xD8 ? "image/jpeg" : "image/png";
                                        thumb = "data:" + mime + ";base64," + Convert.ToBase64String(bytes);
                                        thumbDone = true;
                                    }
                                }
                                catch { }
                            }
                            if (!thumbDone && thumbTries >= 4) { thumb = "none"; thumbDone = true; }
                        }

                        mediaJson = "{\"title\":" + Json.Str(props.Title) + ",\"artist\":" + Json.Str(props.Artist) +
                                    ",\"playing\":" + Json.Bool(playing) + ",\"position\":" + Json.Num(Math.Round(position, 1)) +
                                    ",\"duration\":" + Json.Num(Math.Round(duration, 1)) + ",\"thumb\":" + Json.Str(thumb) + "}";
                    }
                }
                catch { }
                if (mediaJson == "null") lastTrackKey = "";   // aynı parça geri gelirse kapağı yeniden gönderilsin

                Emit("{\"t\":\"winrt\",\"radios\":" + radiosJson + ",\"notifMode\":" + Json.Str(notifMode) +
                     ",\"notifAccess\":" + Json.Str(notifAccess) + ",\"notifs\":[" + string.Join(",", notifs) + "],\"media\":" + mediaJson + "}");
                Thread.Sleep(1000);
            }
        }

        // Akış boyutunu bildirmeyen uygulamalar (ör. Chrome) için parça parça okunur; en fazla 4 MB
        static byte[] ReadAll(IRandomAccessStreamReference reference)
        {
            using (var stream = Await(reference.OpenReadAsync()))
            using (var reader = new DataReader(stream))
            {
                reader.InputStreamOptions = InputStreamOptions.Partial;
                var buffer = new MemoryStream();
                while (buffer.Length < 4 * 1024 * 1024)
                {
                    uint count = Await(reader.LoadAsync(65536));
                    if (count == 0) break;
                    var chunk = new byte[count];
                    reader.ReadBytes(chunk);
                    buffer.Write(chunk, 0, (int)count);
                }
                return buffer.ToArray();
            }
        }

        // ===== Store sürümü: Windows ile başlatma görevi =====
        static int StartupCommand(string action)
        {
            try
            {
                var task = Await(StartupTask.GetAsync("SlackStartup"));
                if (action == "enable") Await(task.RequestEnableAsync());
                else if (action == "disable") task.Disable();
                Console.Out.Write(task.State.ToString());
                return 0;
            }
            catch
            {
                Console.Out.Write("Error");
                return 1;
            }
        }
    }
}
