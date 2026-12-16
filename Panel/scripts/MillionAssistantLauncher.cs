using System;
using System.IO;
using System.Management.Automation;
using System.Management.Automation.Runspaces;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

internal static class Program
{
    [STAThread]
    private static int Main(string[] args)
    {
        Assembly asm = Assembly.GetExecutingAssembly();
        string exePath = asm.Location;
        string exeDir = Path.GetDirectoryName(exePath) ?? AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');

        Environment.SetEnvironmentVariable("MILLION_ASSISTANT_HOME", exeDir);
        Environment.SetEnvironmentVariable("MILLION_ASSISTANT_EXE", exePath);
        Environment.CurrentDirectory = exeDir;

        string scriptText;
        using (Stream res = asm.GetManifestResourceStream("million-assistant.ps1"))
        {
            if (res == null)
            {
                MessageBox.Show("Embedded script not found.", "Million Assistant", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 1;
            }
            using (StreamReader sr = new StreamReader(res, Encoding.UTF8))
            {
                scriptText = sr.ReadToEnd();
            }
        }

        try
        {
            InitialSessionState iss = InitialSessionState.CreateDefault();
            using (Runspace rs = RunspaceFactory.CreateRunspace(iss))
            {
                rs.ApartmentState = ApartmentState.STA;
                rs.ThreadOptions = PSThreadOptions.UseCurrentThread;
                rs.Open();

                using (PowerShell ps = PowerShell.Create())
                {
                    ps.Runspace = rs;
                    ps.AddScript("Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass -Force -ErrorAction SilentlyContinue\n" + scriptText);
                    ps.Invoke();

                    if (ps.HadErrors && ps.Streams.Error.Count > 0)
                    {
                        StringBuilder sb = new StringBuilder();
                        foreach (ErrorRecord err in ps.Streams.Error)
                        {
                            sb.AppendLine(err.ToString());
                        }
                        MessageBox.Show(sb.ToString(), "Million Assistant Error", MessageBoxButtons.OK, MessageBoxIcon.Error);
                        return 1;
                    }
                }
            }
            return 0;
        }
        catch (Exception ex)
        {
            MessageBox.Show(ex.ToString(), "Million Assistant Error", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
