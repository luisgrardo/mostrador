# Puente de impresión para Mostrador: convierte una térmica USB de la laptop en impresora de red.
# Escucha en TCP (por omisión 9101) y manda tal cual (RAW, ESC/POS) lo que recibe a la impresora de Windows.
# Uso: powershell -NoProfile -ExecutionPolicy Bypass -File impresora-red.ps1 [-Impresora "POS80 Series"] [-Puerto 9101]
param(
  [string]$Impresora = 'POS80 Series',
  [int]$Puerto = 9101
)

Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
public class ImpresoraRaw {
 [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public class DOCINFO { public string pDocName; public string pOutputFile; public string pDataType; }
 [DllImport("winspool.drv", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool OpenPrinter(string n, out IntPtr h, IntPtr d);
 [DllImport("winspool.drv")] static extern bool ClosePrinter(IntPtr h);
 [DllImport("winspool.drv", CharSet=CharSet.Unicode)] static extern int StartDocPrinter(IntPtr h, int l, DOCINFO di);
 [DllImport("winspool.drv")] static extern bool EndDocPrinter(IntPtr h);
 [DllImport("winspool.drv")] static extern bool StartPagePrinter(IntPtr h);
 [DllImport("winspool.drv")] static extern bool EndPagePrinter(IntPtr h);
 [DllImport("winspool.drv")] static extern bool WritePrinter(IntPtr h, byte[] b, int c, out int w);
 public static int Enviar(string p, byte[] b) {
  IntPtr h; if (!OpenPrinter(p, out h, IntPtr.Zero)) return -1;
  try { StartDocPrinter(h, 1, new DOCINFO { pDocName = "Mostrador", pDataType = "RAW" }); StartPagePrinter(h);
        int w; WritePrinter(h, b, b.Length, out w); EndPagePrinter(h); EndDocPrinter(h); return w; }
  finally { ClosePrinter(h); }
 }
}
"@

$bitacora = Join-Path $env:TEMP 'mostrador-impresora.log'
function Anotar([string]$m) { "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $m" | Add-Content -Path $bitacora }

$escucha = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Any, $Puerto)
$escucha.Start()
Anotar "escuchando en el puerto $Puerto para '$Impresora'"
while ($true) {
  $cliente = $escucha.AcceptTcpClient()
  try {
    $origen = $cliente.Client.RemoteEndPoint.ToString()
    $flujo = $cliente.GetStream()
    $flujo.ReadTimeout = 3000
    $datos = New-Object System.IO.MemoryStream
    $bufer = New-Object byte[] 8192
    try {
      while (($n = $flujo.Read($bufer, 0, $bufer.Length)) -gt 0) { $datos.Write($bufer, 0, $n) }
    } catch [System.IO.IOException] { } # el cliente dejó de mandar sin cerrar: se imprime lo recibido
    if ($datos.Length -gt 0) {
      $w = [ImpresoraRaw]::Enviar($Impresora, $datos.ToArray())
      Anotar "$origen -> $($datos.Length) bytes, impresora respondió $w"
    }
  } catch {
    Anotar "error: $($_.Exception.Message)"
  } finally {
    $cliente.Close()
  }
}
