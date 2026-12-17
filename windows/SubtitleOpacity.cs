using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

internal sealed class SubtitleWindow
{
    internal IntPtr Handle;
    internal uint ProcessId;
    internal string Title;
    internal string Browser;

    public override string ToString()
    {
        return Browser + "  ·  " + Title;
    }
}

internal static class SubtitleOpacity
{
    private const int ExtendedStyle = -20;
    private const int Topmost = 0x00000008;
    private const int Layered = 0x00080000;
    private const uint UseAlpha = 2;
    private const string OpacityMarker = "f0rest-1.youtube-subtitle-float.opacity";

    private delegate bool WindowCallback(IntPtr handle, IntPtr context);

    [DllImport("user32.dll")]
    private static extern bool EnumWindows(WindowCallback callback, IntPtr context);

    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr handle);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr handle, out uint processId);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr handle, StringBuilder text, int capacity);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(IntPtr handle, StringBuilder text, int capacity);

    [DllImport("user32.dll", EntryPoint = "GetWindowLongW")]
    private static extern int GetWindowLong(IntPtr handle, int index);

    [DllImport("user32.dll", EntryPoint = "SetWindowLongW")]
    private static extern int SetWindowLong(IntPtr handle, int index, int value);

    [DllImport("user32.dll")]
    private static extern bool SetLayeredWindowAttributes(IntPtr handle, uint color, byte alpha, uint flags);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr GetProp(IntPtr handle, string name);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern bool SetProp(IntPtr handle, string name, IntPtr value);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr RemoveProp(IntPtr handle, string name);

    internal static List<SubtitleWindow> FindWindows()
    {
        var windows = new List<SubtitleWindow>();
        EnumWindows((handle, context) =>
        {
            var window = Describe(handle);
            if (window != null) windows.Add(window);
            return true;
        }, IntPtr.Zero);
        return windows;
    }

    internal static SubtitleWindow Describe(IntPtr handle)
    {
        if (!IsWindowVisible(handle) || (GetWindowLong(handle, ExtendedStyle) & Topmost) == 0)
            return null;

        var text = new StringBuilder(512);
        GetClassName(handle, text, text.Capacity);
        if (text.ToString() != "Chrome_WidgetWin_1") return null;
        GetWindowText(handle, text, text.Capacity);
        if (text.Length == 0) return null;

        uint processId;
        GetWindowThreadProcessId(handle, out processId);
        string name;
        try
        {
            using (var process = Process.GetProcessById((int)processId))
                name = process.ProcessName;
        }
        catch (ArgumentException) { return null; }
        catch (InvalidOperationException) { return null; }

        var browser = name == "chrome" ? "Chrome" : name == "msedge" ? "Edge" : null;
        return browser == null ? null : new SubtitleWindow
        {
            Handle = handle,
            ProcessId = processId,
            Title = text.ToString(),
            Browser = browser
        };
    }

    internal static bool IsTranslucent(SubtitleWindow window)
    {
        return GetProp(window.Handle, OpacityMarker) != IntPtr.Zero;
    }

    internal static bool Toggle(SubtitleWindow window, out string error)
    {
        return SetOpacity(window, IsTranslucent(window) ? 100 : 80, out error);
    }

    internal static bool SetOpacity(SubtitleWindow window, int opacity, out string error)
    {
        var current = Describe(window.Handle);
        if (current == null || current.ProcessId != window.ProcessId || current.Title != window.Title)
        {
            error = "字幕浮窗已关闭或切换了视频。请重新运行这个工具。";
            return false;
        }

        int style = GetWindowLong(window.Handle, ExtendedStyle);
        bool owned = IsTranslucent(window);
        if ((style & Layered) != 0 && !owned)
        {
            error = "该窗口已经由其他程序设置了透明度。";
            return false;
        }

        if (opacity == 100)
        {
            if (!owned || SetWindowLong(window.Handle, ExtendedStyle, style & ~Layered) != 0)
            {
                RemoveProp(window.Handle, OpacityMarker);
                error = null;
                return true;
            }
        }
        else if (owned || SetProp(window.Handle, OpacityMarker, new IntPtr(1)))
        {
            bool layered = (style & Layered) != 0 || SetWindowLong(window.Handle, ExtendedStyle, style | Layered) != 0;
            if (layered && SetLayeredWindowAttributes(window.Handle, 0, (byte)Math.Round(opacity * 255.0 / 100), UseAlpha))
            {
                error = null;
                return true;
            }
            if (!owned)
            {
                if (layered) SetWindowLong(window.Handle, ExtendedStyle, style);
                RemoveProp(window.Handle, OpacityMarker);
            }
        }

        error = "Windows 暂时无法调整这个浮窗。请关闭并重新打开字幕浮窗后再试。";
        return false;
    }
}

internal static class SubtitleOpacityApp
{
    private const string AppTitle = "字幕浮窗半透明";

    [STAThread]
    internal static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        var windows = SubtitleOpacity.FindWindows();
        if (windows.Count == 0)
        {
            MessageBox.Show("请先在 Chrome 或 Edge 中打开字幕浮窗，再运行这个工具。",
                AppTitle, MessageBoxButtons.OK, MessageBoxIcon.Information);
            return;
        }

        using (var form = new Form())
        using (var font = new Font("Microsoft YaHei UI", 10))
        {
            form.Text = AppTitle;
            form.Font = font;
            form.StartPosition = FormStartPosition.CenterScreen;
            form.ClientSize = new Size(490, 185);
            form.MinimumSize = new Size(350, 195);
            form.MaximizeBox = false;
            form.MinimizeBox = false;

            var layout = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(12), RowCount = 3, ColumnCount = 1 };
            layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            layout.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            var instruction = new Label { AutoSize = true, Text = "选择要调整的字幕浮窗。半透明模式为 80% 不透明度。" };
            var list = new ListBox { Dock = DockStyle.Fill, AccessibleName = "可调整的浏览器浮窗" };
            list.Items.AddRange(windows.ToArray());
            list.SelectedIndex = 0;
            var action = new Button { AutoSize = true, Anchor = AnchorStyles.Right };

            Action updateAction = () =>
            {
                var window = list.SelectedItem as SubtitleWindow;
                action.Enabled = window != null;
                action.Text = window != null && SubtitleOpacity.IsTranslucent(window)
                    ? "恢复不透明" : "设为半透明";
            };
            list.SelectedIndexChanged += (sender, args) => updateAction();
            updateAction();
            action.Click += (sender, args) =>
            {
                var window = list.SelectedItem as SubtitleWindow;
                if (window == null) return;
                string error;
                if (SubtitleOpacity.Toggle(window, out error)) form.Close();
                else MessageBox.Show(form, error, AppTitle, MessageBoxButtons.OK, MessageBoxIcon.Warning);
            };
            list.DoubleClick += (sender, args) => action.PerformClick();
            layout.Controls.Add(instruction, 0, 0);
            layout.Controls.Add(list, 0, 1);
            layout.Controls.Add(action, 0, 2);
            form.Controls.Add(layout);
            form.AcceptButton = action;
            Application.Run(form);
        }
    }
}
