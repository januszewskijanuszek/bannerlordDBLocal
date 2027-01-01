// The whole "Calradia Companion.exe": puts a downloaded update in place, then runs the app with the Python that lies next to it.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using System.Windows.Forms;

[assembly: AssemblyTitle("Calradia Companion")]
[assembly: AssemblyProduct("Calradia Companion")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: TargetFramework(".NETFramework,Version=v4.8")]

static class Starter
{
    [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr LoadLibraryEx(string file, IntPtr zero, uint flags);
    [DllImport("python311", CallingConvention = CallingConvention.Cdecl)] static extern int Py_Main(int count, IntPtr[] args);

    static readonly string Root = AppDomain.CurrentDomain.BaseDirectory;
    static readonly string New = Path.Combine(Root, "update"), Old = Path.Combine(Root, "update-old");

    [STAThread]
    static int Main(string[] args)
    {
        try
        {
            List<string> rest = new List<string>(args);
            int at = rest.IndexOf("--after");
            if (at >= 0 && at + 1 < rest.Count)
            {
                WaitFor(rest[at + 1]);
                rest.RemoveRange(at, 2);
            }
            Update();
            if (LoadLibraryEx(Path.Combine(Root, @"python\python311.dll"), IntPtr.Zero, 8) == IntPtr.Zero)
                throw new Exception("A part of the app is missing. Install it again; your designs and settings are kept.");
            List<string> all = new List<string> { Assembly.GetExecutingAssembly().Location, Path.Combine(Root, @"app\app.py") };
            all.AddRange(rest);
            IntPtr[] raw = new IntPtr[all.Count + 1];
            for (int i = 0; i < all.Count; i++) raw[i] = Marshal.StringToHGlobalUni(all[i]);
            int code = Py_Main(all.Count, raw);
            if (code != 0 && rest.Count == 0) throw new Exception("The app stopped because of an error (" + code + ").");
            return code;
        }
        catch (Exception e)
        {
            if (args.Length == 0 || args[0] == "--after") MessageBox.Show(e.Message, "Calradia Companion", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return 1;
        }
    }

    static void WaitFor(string pid)
    {
        int id;
        if (!int.TryParse(pid, out id)) return;
        try { Process.GetProcessById(id).WaitForExit(20000); } catch (ArgumentException) { }
    }

    static string Inside(string name)
    {
        string full = Path.GetFullPath(Path.Combine(Root, name));
        if (!full.StartsWith(Root, StringComparison.OrdinalIgnoreCase)) throw new Exception("The update names a file outside the app.");
        return full;
    }

    static void Move(string from, string to)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(to));
        File.Move(from, to);
    }

    // update\ready lists what to do: "+file" takes the file from update\new, "-file" removes it. It is written last, when
    // every download has been checked. Should anything fail here, all files go back to where they were.
    static void Update()
    {
        string list = Path.Combine(New, "ready");
        try { if (Directory.Exists(Old)) Directory.Delete(Old, true); } catch (Exception) { }
        if (!File.Exists(list)) return;
        List<string[]> done = new List<string[]>();
        try
        {
            foreach (string line in File.ReadAllLines(list))
            {
                if (line.Length < 2) continue;
                string name = line.Substring(1), to = Inside(name), kept = Path.Combine(Old, name), from = Path.Combine(New, "new", name);
                if (File.Exists(to)) { Move(to, kept); done.Add(new string[] { kept, to }); }
                if (line[0] == '+') { Move(from, to); done.Add(new string[] { to, from }); }
            }
        }
        catch (Exception e)
        {
            for (int i = done.Count - 1; i >= 0; i--) try { Move(done[i][0], done[i][1]); } catch (Exception) { }
            MessageBox.Show("The update could not be put in place, so the version you had stays.\n\n" + e.Message, "Calradia Companion");
        }
        try { Directory.Delete(New, true); } catch (Exception) { try { File.Delete(list); } catch (Exception) { } }
        try { if (Directory.Exists(Old)) Directory.Delete(Old, true); } catch (Exception) { }     // the running .exe itself goes next time
    }
}
