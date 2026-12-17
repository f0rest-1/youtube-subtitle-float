using Microsoft.Win32;
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal static class SubtitleOpacityHost
{
    private const string HostName = "com.subtitle_float.opacity";
    private const string SetupTitle = "字幕浮窗透明度设置";
    private const string CompactMarker = "f0rest-1.youtube-subtitle-float.compact";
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
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Rect { public int Left, Top, Right, Bottom; }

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

        if (!request.compact.HasValue && (request.opacity < 35 || request.opacity > 100))
            return new { ok = false, error = "host" };

        var window = SubtitleOpacity.Describe(GetForegroundWindow());
        if (!Matches(window, request))
        {
            var matches = SubtitleOpacity.FindWindows().FindAll(candidate => Matches(candidate, request));
            if (matches.Count != 1) return new { ok = false, error = "window" };
            window = matches[0];
        }

        if (request.compact.HasValue)
            return new { ok = SetCompact(window.Handle, request), error = "compact" };

        string error;
        return new { ok = SubtitleOpacity.SetOpacity(window, request.opacity, out error), error = error == null ? null : "host" };
    }

    private static bool SetCompact(IntPtr window, Request request)
    {
        bool marked = GetProp(window, CompactMarker) != IntPtr.Zero;
        if (!request.compact.Value)
        {
            if (!marked) return true;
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
        bool ownsMarker = marked || SetProp(window, CompactMarker, new IntPtr(1));
        if (ownsMarker && SetWindowRgn(window, region, true) != 0) return true;

        // Windows owns the region only after SetWindowRgn succeeds.
        DeleteObject(region);
        if (ownsMarker && !marked) RemoveProp(window, CompactMarker);
        return false;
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
