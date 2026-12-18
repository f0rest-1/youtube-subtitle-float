using Microsoft.Win32;
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal static class SubtitleOpacityHost
{
    private const string HostName = "com.subtitle_float.opacity";
    private const string SetupTitle = "字幕浮窗透明度设置";
    private const string CompactMarker = "f0rest-1.youtube-subtitle-float.compact";
    private const int WindowStyle = -16;
    private const int ExtendedStyle = -20;
    private const int CaptionStyle = 0x00C00000;
    private const int NoRedirectionBitmap = 0x00200000;
    private const int NonClientRenderingPolicy = 2;
    private const int SystemBackdropType = 38;
    private const int DisableNonClientRendering = 1;
    private const int NoSystemBackdrop = 1;
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();

    public sealed class Request
    {
        public int opacity { get; set; }
        public string title { get; set; }
        public int width { get; set; }
        public int height { get; set; }
        public bool? compact { get; set; }
        public int innerWidth { get; set; }
        public int innerHeight { get; set; }
        public bool drag { get; set; }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Rect { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    private struct Point { public int X, Y; }

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    private static extern bool GetWindowRect(IntPtr window, out Rect rect);

    [DllImport("user32.dll")]
    private static extern uint GetDpiForWindow(IntPtr window);

    [DllImport("user32.dll")]
    private static extern bool SetProcessDpiAwarenessContext(IntPtr context);

    [DllImport("gdi32.dll")]
    private static extern IntPtr CreateRoundRectRgn(int left, int top, int right, int bottom, int ellipseWidth, int ellipseHeight);

    [DllImport("gdi32.dll")]
    private static extern bool DeleteObject(IntPtr handle);

    [DllImport("user32.dll")]
    private static extern int SetWindowRgn(IntPtr window, IntPtr region, bool redraw);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr GetProp(IntPtr window, string name);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern bool SetProp(IntPtr window, string name, IntPtr value);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr RemoveProp(IntPtr window, string name);

    [DllImport("user32.dll")]
    private static extern bool GetCursorPos(out Point point);

    [DllImport("user32.dll")]
    private static extern IntPtr WindowFromPoint(Point point);

    [DllImport("user32.dll")]
    private static extern IntPtr GetAncestor(IntPtr window, uint flag);

    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int key);

    [DllImport("user32.dll")]
    private static extern int GetSystemMetrics(int index);

    [DllImport("user32.dll")]
    private static extern bool SetWindowPos(IntPtr window, IntPtr order, int x, int y, int width, int height, uint flags);

    [DllImport("user32.dll", EntryPoint = "GetWindowLongW")]
    private static extern int GetWindowLong(IntPtr window, int index);

    [DllImport("user32.dll", EntryPoint = "SetWindowLongW")]
    private static extern int SetWindowLong(IntPtr window, int index, int value);

    [DllImport("dwmapi.dll")]
    private static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out int value, int size);

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);

    [STAThread]
    public static int Main(string[] args)
    {
        if (args.Length == 0 || args[0] == "--install")
        {
            try
            {
                Install();
                if (args.Length == 0)
                    MessageBox.Show("透明度设置已启用。重新加载扩展并刷新视频页后，可在字幕小窗里直接调整。",
                        SetupTitle, MessageBoxButtons.OK, MessageBoxIcon.Information);
                return 0;
            }
            catch (Exception error)
            {
                if (args.Length == 0)
                    MessageBox.Show(error.Message, SetupTitle, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                else Console.Error.WriteLine(error.Message);
                return 1;
            }
        }

        if (!args[0].StartsWith("chrome-extension://", StringComparison.Ordinal)) return 1;
        SetProcessDpiAwarenessContext(new IntPtr(-4));
        using (var input = new BinaryReader(Console.OpenStandardInput()))
        using (var output = new BinaryWriter(Console.OpenStandardOutput()))
        {
            object reply;
            try
            {
                int length = input.ReadInt32();
                if (length < 2 || length > 4096) return 1;
                byte[] bytes = input.ReadBytes(length);
                if (bytes.Length != length) return 1;
                reply = Apply(Json.Deserialize<Request>(Encoding.UTF8.GetString(bytes)));
            }
            catch
            {
                reply = new { ok = false, error = "host" };
            }
            byte[] response = Encoding.UTF8.GetBytes(Json.Serialize(reply));
            output.Write(response.Length);
            output.Write(response);
            output.Flush();
        }
        return 0;
    }

    private static object Apply(Request request)
    {
        if (request == null || String.IsNullOrEmpty(request.title) || request.title.Length > 511 ||
            request.width < 1 || request.height < 1)
            return new { ok = false, error = "host" };

        if (!request.drag && !request.compact.HasValue && (request.opacity < 35 || request.opacity > 100))
            return new { ok = false, error = "host" };

        var window = SubtitleOpacity.Describe(GetForegroundWindow());
        if (!Matches(window, request))
        {
            var matches = SubtitleOpacity.FindWindows().FindAll(candidate => Matches(candidate, request));
            if (matches.Count != 1) return new { ok = false, error = "window" };
            window = matches[0];
        }

        if (request.drag)
            return new { ok = DragWindow(window.Handle), error = "window" };

        if (request.compact.HasValue)
            return new { ok = SetCompact(window.Handle, request), error = "compact" };

        string error;
        return new { ok = SubtitleOpacity.SetOpacity(window, request.opacity, out error), error = error == null ? null : "host" };
    }

    private static bool DragWindow(IntPtr window)
    {
        const int SwapButton = 23;
        const int LeftButton = 1;
        const int RightButton = 2;
        const uint RootWindow = 2;
        const uint MoveOnly = 0x0215; // Keep size, z-order, activation and owner order.
        int primaryButton = GetSystemMetrics(SwapButton) == 0 ? LeftButton : RightButton;
        Rect windowBounds;
        Point cursor;
        if (GetProp(window, CompactMarker) == IntPtr.Zero ||
            (GetAsyncKeyState(primaryButton) & 0x8000) == 0 || !GetCursorPos(out cursor) ||
            GetAncestor(WindowFromPoint(cursor), RootWindow) != window ||
            !GetWindowRect(window, out windowBounds))
            return false;

        // The cursor and native window use the same physical screen coordinates.
        int gripX = cursor.X - windowBounds.Left;
        int gripY = cursor.Y - windowBounds.Top;
        int left = windowBounds.Left, top = windowBounds.Top;
        var elapsed = Stopwatch.StartNew();
        while ((GetAsyncKeyState(primaryButton) & 0x8000) != 0 &&
               GetProp(window, CompactMarker) != IntPtr.Zero && elapsed.ElapsedMilliseconds < 60000)
        {
            if (!GetCursorPos(out cursor)) return false;
            int nextLeft = cursor.X - gripX, nextTop = cursor.Y - gripY;
            if (nextLeft != left || nextTop != top)
            {
                if (!SetWindowPos(window, IntPtr.Zero, nextLeft, nextTop, 0, 0, MoveOnly)) return false;
                left = nextLeft;
                top = nextTop;
            }
            Thread.Sleep(12);
        }
        return true;
    }

    private static bool SetCompact(IntPtr window, Request request)
    {
        int savedFrame = GetProp(window, CompactMarker).ToInt32();
        if (!request.compact.Value)
        {
            if (savedFrame == 0) return true;
            SetCompactFrame(window, savedFrame, false);
            if (SetWindowRgn(window, IntPtr.Zero, true) == 0) return false;
            RemoveProp(window, CompactMarker);
            return true;
        }

        int sideInsets = request.width - request.innerWidth;
        int verticalInsets = request.height - request.innerHeight;
        if (request.innerWidth <= 0 || request.innerHeight <= 0 ||
            sideInsets < 0 || sideInsets > 48 || verticalInsets <= sideInsets / 2 || verticalInsets > 100)
            return false;

        double scale = GetDpiForWindow(window) / 96.0;
        if (scale <= 0) return false;
        int left = (int)Math.Round(sideInsets * scale / 2);
        int top = (int)Math.Round((verticalInsets - sideInsets / 2.0) * scale);
        int right = left + (int)Math.Round(request.innerWidth * scale);
        int bottom = top + (int)Math.Round(request.innerHeight * scale);
        int corner = (int)Math.Round(12 * scale);
        IntPtr region = CreateRoundRectRgn(left, top, right, bottom, corner, corner);
        if (region == IntPtr.Zero) return false;
        bool entering = savedFrame == 0;
        if (entering)
        {
            savedFrame = SaveFrame(window);
            if (!SetProp(window, CompactMarker, new IntPtr(savedFrame)))
            {
                DeleteObject(region);
                return false;
            }
            SetCompactFrame(window, savedFrame, true);
        }
        if (SetWindowRgn(window, region, true) != 0) return true;

        // Windows owns the region only after SetWindowRgn succeeds.
        DeleteObject(region);
        if (entering)
        {
            SetCompactFrame(window, savedFrame, false);
            RemoveProp(window, CompactMarker);
        }
        return false;
    }

    private static int SaveFrame(IntPtr window)
    {
        int policy, backdrop;
        if (DwmGetWindowAttribute(window, NonClientRenderingPolicy, out policy, sizeof(int)) != 0) policy = 0;
        if (DwmGetWindowAttribute(window, SystemBackdropType, out backdrop, sizeof(int)) != 0) backdrop = 0;
        return 1 | (GetWindowLong(window, WindowStyle) & CaptionStyle) |
            (GetWindowLong(window, ExtendedStyle) & NoRedirectionBitmap) |
            ((policy & 3) << 4) | ((backdrop & 7) << 8);
    }

    private static void SetCompactFrame(IntPtr window, int savedFrame, bool compact)
    {
        int style = GetWindowLong(window, WindowStyle);
        int extendedStyle = GetWindowLong(window, ExtendedStyle);
        int restoredStyle = compact ? 0 : savedFrame;
        SetWindowLong(window, WindowStyle, (style & ~CaptionStyle) | (restoredStyle & CaptionStyle));
        SetWindowLong(window, ExtendedStyle, (extendedStyle & ~NoRedirectionBitmap) | (restoredStyle & NoRedirectionBitmap));
        const uint RefreshFrame = 0x0037; // Recalculate the frame in place without activation or z-order changes.
        SetWindowPos(window, IntPtr.Zero, 0, 0, 0, 0, RefreshFrame);

        // The DWM backdrop can retain the title bar's fill even when the window region clips it.
        int policy = compact ? DisableNonClientRendering : (savedFrame >> 4) & 3;
        int backdrop = compact ? NoSystemBackdrop : (savedFrame >> 8) & 7;
        DwmSetWindowAttribute(window, NonClientRenderingPolicy, ref policy, sizeof(int));
        DwmSetWindowAttribute(window, SystemBackdropType, ref backdrop, sizeof(int));
    }

    private static bool Matches(SubtitleWindow window, Request request)
    {
        Rect bounds;
        if (window == null || window.Title != request.title || !GetWindowRect(window.Handle, out bounds))
            return false;

        double scale = GetDpiForWindow(window.Handle) / 96.0;
        return scale > 0 && Math.Abs((bounds.Right - bounds.Left) / scale - request.width) <= 24 &&
            Math.Abs((bounds.Bottom - bounds.Top) / scale - request.height) <= 24;
    }

    private static void Install()
    {
        string directory = AppDomain.CurrentDomain.BaseDirectory;
        string extension = Path.GetFullPath(Path.Combine(directory, "extension"));
        if (!File.Exists(Path.Combine(extension, "manifest.json")))
            throw new FileNotFoundException("请解压完整安装包，并在 extension 文件夹的同级目录运行这个工具。");

        // An unpacked Chromium extension on Windows derives its ID from its UTF-16 path.
        extension = Char.ToUpperInvariant(extension[0]) + extension.Substring(1);
        string id;
        using (var sha = SHA256.Create())
        {
            byte[] hash = sha.ComputeHash(Encoding.Unicode.GetBytes(extension));
            var letters = new StringBuilder(32);
            for (int index = 0; index < 16; index++)
                letters.Append((char)('a' + (hash[index] >> 4))).Append((char)('a' + (hash[index] & 15)));
            id = letters.ToString();
        }

        string executable;
        using (var process = Process.GetCurrentProcess()) executable = process.MainModule.FileName;
        string manifest = Path.Combine(directory, HostName + ".json");
        File.WriteAllText(manifest, Json.Serialize(new
        {
            name = HostName,
            description = SetupTitle,
            path = executable,
            type = "stdio",
            allowed_origins = new[] { "chrome-extension://" + id + "/" }
        }), new UTF8Encoding(false));
        foreach (string browser in new[] { @"Google\Chrome", @"Microsoft\Edge" })
        {
            using (var key = Registry.CurrentUser.CreateSubKey(@"Software\" + browser + @"\NativeMessagingHosts\" + HostName))
                key.SetValue("", manifest, RegistryValueKind.String);
        }
    }
}
