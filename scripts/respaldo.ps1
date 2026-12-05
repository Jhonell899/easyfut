<#
.SYNOPSIS
  Respaldo de la base de EasyFut (Supabase) con sus reglas: cuándo, qué, dónde, cuántos
  se guardan y cómo se prueba que sirven. Guía completa: docs/respaldos.md

.DESCRIPTION
  Usa la imagen oficial de PostgreSQL en Docker (no hace falta instalar nada más).
  La cadena de conexión se guarda cifrada para tu usuario de Windows, fuera del proyecto.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\respaldo.ps1 -Configurar
  powershell -ExecutionPolicy Bypass -File scripts\respaldo.ps1
  powershell -ExecutionPolicy Bypass -File scripts\respaldo.ps1 -Etiqueta antes-de-migracion
  powershell -ExecutionPolicy Bypass -File scripts\respaldo.ps1 -Probar
  powershell -ExecutionPolicy Bypass -File scripts\respaldo.ps1 -Lista
  powershell -ExecutionPolicy Bypass -File scripts\respaldo.ps1 -Programar
  powershell -ExecutionPolicy Bypass -File scripts\respaldo.ps1 -Descifrar -Ruta <carpeta de un respaldo de la nube>
#>
[CmdletBinding(DefaultParameterSetName = 'Respaldar')]
param(
  # De qué base: producción (la real) o prueba (testfut)
  [ValidateSet('produccion', 'prueba')]
  [string] $Base = 'produccion',

  # Por qué se hace: semanal (la tarea del lunes), antes-de-migracion o manual
  [Parameter(ParameterSetName = 'Respaldar')]
  [ValidateSet('semanal', 'antes-de-migracion', 'manual')]
  [string] $Etiqueta = 'manual',

  # Lo usa la tarea programada: abre Docker Desktop si está cerrado y escribe un registro
  [Parameter(ParameterSetName = 'Respaldar')]
  [switch] $Desatendido,

  [Parameter(ParameterSetName = 'Configurar', Mandatory)]
  [switch] $Configurar,

  [Parameter(ParameterSetName = 'Probar', Mandatory)]
  [switch] $Probar,

  # Con -Probar: la carpeta de un respaldo (por defecto, el último completo).
  # Con -Descifrar: la carpeta donde bajaste un respaldo de la nube (repositorio privado easyfut-respaldos)
  [Parameter(ParameterSetName = 'Probar')]
  [Parameter(ParameterSetName = 'Descifrar', Mandatory)]
  [string] $Ruta,

  [Parameter(ParameterSetName = 'Descifrar', Mandatory)]
  [switch] $Descifrar,

  [Parameter(ParameterSetName = 'Lista', Mandatory)]
  [switch] $Lista,

  [Parameter(ParameterSetName = 'Programar', Mandatory)]
  [switch] $Programar,

  # Dónde se guardan los respaldos (SIEMPRE fuera del proyecto)
  [string] $Carpeta = (Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'EasyFut-respaldos')
)

Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'

# =============================================================================
# LAS REGLAS (explicadas en docs/respaldos.md)
# =============================================================================
$REGLAS = @{
  Ultimos              = 8    # siempre se guardan los últimos 8 respaldos completos
  MesesMensuales       = 12   # y el primero de cada mes, durante 12 meses
  DiasAntesDeMigracion = 90   # y los de "antes-de-migracion", durante 90 días
  DiasIncompletos      = 7    # uno que salió mal se borra a los 7 días
  DiasAviso            = 8    # si el último respaldo tiene más días que esto, se avisa
  VersionMinima        = 17   # pg_dump nunca más viejo que la base (17 sirve para 15, 16 y 17)
}
$PATRON_CARPETA = '^(?<fecha>\d{4}-\d{2}-\d{2})_(?<hora>\d{4})_(?<etiqueta>semanal|antes-de-migracion|manual)$'
$CONTENEDOR_PRUEBA = 'easyfut-prueba-restaurar'

# =============================================================================
# Ayudas
# =============================================================================
function Write-Paso([string] $texto) { Write-Host "-> $texto" -ForegroundColor Cyan }
function Write-Bien([string] $texto) { Write-Host "OK $texto" -ForegroundColor Green }
function Write-Aviso([string] $texto) { Write-Host "!! $texto" -ForegroundColor Yellow }

function Get-RaizProyecto { Split-Path -Parent $PSScriptRoot }

# ¿La ruta $hijo está dentro de $padre (o es la misma)?
function Test-DentroDe([string] $hijo, [string] $padre) {
  $sep = [IO.Path]::DirectorySeparatorChar
  $h = [IO.Path]::GetFullPath($hijo).TrimEnd($sep) + $sep
  $p = [IO.Path]::GetFullPath($padre).TrimEnd($sep) + $sep
  return $h.StartsWith($p, [StringComparison]::OrdinalIgnoreCase)
}

# Regla: los respaldos nunca van dentro del proyecto (el repositorio es público)
function Assert-FueraDelProyecto([string] $carpeta) {
  if (Test-DentroDe $carpeta (Get-RaizProyecto)) {
    throw "Los respaldos no pueden ir dentro del proyecto (el repositorio es público y tienen datos de clientes). Elige otra carpeta con -Carpeta."
  }
}

# Cadena de Supabase -> partes. La clave puede tener símbolos: se corta en la ÚLTIMA arroba.
function ConvertFrom-CadenaConexion([string] $cadena) {
  $c = "$cadena".Trim().Trim('"').Trim("'")
  $m = [regex]::Match($c, '^postgres(?:ql)?://(?<usuario>[^:/@\s]+):(?<clave>.+)@(?<servidor>[^:/@\s]+):(?<puerto>\d+)/(?<bd>[^?\s/]+)(?:\?\S*)?$')
  if (-not $m.Success) {
    throw "No parece una cadena de Supabase. Debe verse así: postgresql://postgres.XXXX:TU_CLAVE@aws-0-....pooler.supabase.com:5432/postgres"
  }
  $clave = $m.Groups['clave'].Value
  if ($clave -match 'YOUR-PASSWORD' -or ($clave.StartsWith('[') -and $clave.EndsWith(']'))) {
    throw "Reemplaza [YOUR-PASSWORD] por la clave de la base, sin los corchetes."
  }
  if ($clave -match '%[0-9A-Fa-f]{2}') { $clave = [Uri]::UnescapeDataString($clave) }
  $servidor = $m.Groups['servidor'].Value
  $puerto = [int] $m.Groups['puerto'].Value
  if ($puerto -eq 6543) {
    throw "Esa es la cadena 'Transaction pooler' (puerto 6543). Copia la de 'Session pooler' (puerto 5432)."
  }
  if ($servidor -match '^db\.[a-z0-9]+\.supabase\.co$') {
    throw "Esa es la conexión directa (solo funciona con IPv6). Copia la de 'Session pooler' en Supabase -> Connect."
  }
  $usuario = $m.Groups['usuario'].Value
  $proyecto = $null
  $mp = [regex]::Match($usuario, '^postgres\.(?<ref>[a-z0-9]{20})$')
  if ($mp.Success) { $proyecto = $mp.Groups['ref'].Value }
  if (-not $proyecto) {
    throw "El usuario debe ser postgres.<proyecto> (así lo da la cadena 'Session pooler' de Supabase)."
  }
  return @{
    Usuario   = $usuario
    Clave     = $clave
    Servidor  = $servidor
    Puerto    = $puerto
    BaseDatos = $m.Groups['bd'].Value
    Proyecto  = $proyecto
  }
}

function Get-ArchivoConexion([string] $base) {
  Join-Path (Join-Path $env:LOCALAPPDATA 'EasyFut') "respaldo-$base.dat"
}

function ConvertTo-TextoPlano([Security.SecureString] $seguro) {
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($seguro)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}

# La cadena se guarda cifrada con DPAPI: solo tu usuario de Windows, en esta PC, la puede leer
function Save-Conexion([string] $base, [string] $cadena) {
  $archivo = Get-ArchivoConexion $base
  New-Item -ItemType Directory -Force -Path (Split-Path $archivo) | Out-Null
  $cifrada = ConvertTo-SecureString $cadena -AsPlainText -Force | ConvertFrom-SecureString
  Set-Content -Path $archivo -Value $cifrada -Encoding ASCII
}

function Get-Conexion([string] $base) {
  $archivo = Get-ArchivoConexion $base
  if (-not (Test-Path $archivo)) {
    throw "Falta la conexión de '$base'. Primero: powershell -ExecutionPolicy Bypass -File scripts\respaldo.ps1 -Configurar -Base $base"
  }
  $texto = ConvertTo-TextoPlano (ConvertTo-SecureString (Get-Content -Path $archivo -Raw).Trim())
  return ConvertFrom-CadenaConexion $texto
}

# Corre un programa (docker) y devuelve su código y lo que escribió, sin cortar el script
# cuando escribe avisos en stderr (PowerShell 5.1 los trata como errores)
function Invoke-Nativo([string] $exe, [string[]] $argumentos) {
  $antes = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $salida = & $exe @argumentos 2>&1 | ForEach-Object { "$_" }
    return @{ Codigo = $LASTEXITCODE; Salida = @($salida) }
  } finally {
    $ErrorActionPreference = $antes
  }
}

function Test-Docker {
  if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { return $false }
  return (Invoke-Nativo 'docker' @('info', '--format', '{{.ServerVersion}}')).Codigo -eq 0
}

function Assert-Docker([switch] $Arrancar) {
  if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    throw "Falta Docker Desktop. Instálalo desde docker.com y vuelve a intentar."
  }
  if (Test-Docker) { return }
  $app = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
  if (-not $Arrancar -or -not (Test-Path $app)) {
    throw "Docker Desktop está cerrado. Ábrelo, espera a que diga 'Engine running' y vuelve a correr esto."
  }
  Write-Paso 'Abriendo Docker Desktop (hasta 3 minutos)...'
  Start-Process -FilePath $app | Out-Null
  for ($i = 0; $i -lt 36; $i++) {
    Start-Sleep -Seconds 5
    if (Test-Docker) { return }
  }
  throw "Docker Desktop no arrancó a tiempo."
}

# Corre una herramienta de PostgreSQL dentro de Docker. La conexión va por variables de
# entorno (PGHOST, PGPASSWORD...): la clave nunca aparece en la línea de comandos.
function Invoke-Pg([string] $imagen, $conexion, [string] $carpeta, [string[]] $comando, [switch] $SoloLectura) {
  $argumentos = @('run', '--rm')
  $nombres = @()
  if ($conexion) {
    $valores = @{
      PGHOST = $conexion.Servidor; PGPORT = "$($conexion.Puerto)"; PGUSER = $conexion.Usuario
      PGPASSWORD = $conexion.Clave; PGDATABASE = $conexion.BaseDatos; PGSSLMODE = 'require'
      PGAPPNAME = 'easyfut-respaldo'
    }
    foreach ($k in $valores.Keys) {
      Set-Item -Path "Env:$k" -Value $valores[$k]
      $nombres += $k
      $argumentos += @('-e', $k)
    }
  }
  if ($carpeta) {
    $montaje = "$($carpeta):/respaldo"
    if ($SoloLectura) { $montaje += ':ro' }
    $argumentos += @('-v', $montaje)
  }
  $argumentos += $imagen
  $argumentos += $comando
  try {
    return Invoke-Nativo 'docker' $argumentos
  } finally {
    foreach ($k in $nombres) { Remove-Item -Path "Env:$k" -ErrorAction SilentlyContinue }
  }
}

# Los respaldos de una base, del más nuevo al más viejo
function Get-Respaldos([string] $dirBase) {
  if (-not (Test-Path $dirBase)) { return @() }
  $lista = foreach ($d in Get-ChildItem -Path $dirBase -Directory) {
    $m = [regex]::Match($d.Name, $PATRON_CARPETA)
    if (-not $m.Success) { continue }
    $fecha = [datetime]::ParseExact("$($m.Groups['fecha'].Value) $($m.Groups['hora'].Value)", 'yyyy-MM-dd HHmm', [Globalization.CultureInfo]::InvariantCulture)
    $leeme = Join-Path $d.FullName 'LEEME.txt'
    $completo = (Test-Path $leeme) -and ((Get-Content -Path $leeme -Raw -Encoding UTF8) -match '(?m)^Resultado: completo')
    [pscustomobject]@{ Nombre = $d.Name; Ruta = $d.FullName; Fecha = $fecha; Etiqueta = $m.Groups['etiqueta'].Value; Completo = $completo }
  }
  return @($lista | Sort-Object Fecha -Descending)
}

# LA REGLA DE CUÁNTOS SE GUARDAN. Devuelve cada respaldo con Guardar ($true/$false) y por qué.
function Get-Retencion($respaldos, [datetime] $ahora) {
  $razones = @{}
  $completos = @($respaldos | Where-Object { $_.Completo } | Sort-Object Fecha -Descending)
  foreach ($r in ($completos | Select-Object -First $REGLAS.Ultimos)) {
    $razones[$r.Ruta] = "uno de los últimos $($REGLAS.Ultimos)"
  }
  $desdeMes = $ahora.AddMonths(-$REGLAS.MesesMensuales)
  $porMes = $completos | Where-Object { $_.Fecha -ge $desdeMes } | Group-Object { $_.Fecha.ToString('yyyy-MM') }
  foreach ($g in $porMes) {
    $primero = $g.Group | Sort-Object Fecha | Select-Object -First 1
    if (-not $razones.ContainsKey($primero.Ruta)) { $razones[$primero.Ruta] = "el primero de $($g.Name)" }
  }
  foreach ($r in $completos) {
    if ($r.Etiqueta -eq 'antes-de-migracion' -and $r.Fecha -ge $ahora.AddDays(-$REGLAS.DiasAntesDeMigracion) -and -not $razones.ContainsKey($r.Ruta)) {
      $razones[$r.Ruta] = "antes de una migración (se guarda $($REGLAS.DiasAntesDeMigracion) días)"
    }
  }
  foreach ($r in $respaldos) {
    if (-not $r.Completo -and $r.Fecha -ge $ahora.AddDays(-$REGLAS.DiasIncompletos) -and -not $razones.ContainsKey($r.Ruta)) {
      $razones[$r.Ruta] = "incompleto (se borra a los $($REGLAS.DiasIncompletos) días)"
    }
  }
  foreach ($r in $respaldos) {
    $guardar = $razones.ContainsKey($r.Ruta)
    $razon = 'pasó el tiempo de guardarlo'
    if ($guardar) { $razon = $razones[$r.Ruta] }
    [pscustomobject]@{ Nombre = $r.Nombre; Ruta = $r.Ruta; Fecha = $r.Fecha; Etiqueta = $r.Etiqueta; Completo = $r.Completo; Guardar = $guardar; Razon = $razon }
  }
}

# Borra SOLO carpetas de respaldo de esta base que la regla ya no guarda
function Invoke-Limpieza([string] $dirBase) {
  $plan = @(Get-Retencion (Get-Respaldos $dirBase) (Get-Date))
  foreach ($r in ($plan | Where-Object { -not $_.Guardar })) {
    if (-not [regex]::IsMatch((Split-Path $r.Ruta -Leaf), $PATRON_CARPETA)) { continue }
    if (-not (Test-DentroDe $r.Ruta $dirBase)) { continue }
    Remove-Item -Path $r.Ruta -Recurse -Force
    Write-Host "   borrado $($r.Nombre) ($($r.Razon))"
  }
}

function Test-UltimoReciente([string] $dirBase) {
  $ultimo = @(Get-Respaldos $dirBase | Where-Object { $_.Completo }) | Select-Object -First 1
  if (-not $ultimo) { Write-Aviso "No hay ningún respaldo completo de '$Base' todavía."; return }
  $dias = [math]::Floor(((Get-Date) - $ultimo.Fecha).TotalDays)
  if ($dias -gt $REGLAS.DiasAviso) {
    Write-Aviso "El último respaldo completo de '$Base' tiene $dias días. Haz uno ahora."
  }
}

function Get-Tamano([string] $archivo) {
  $b = (Get-Item $archivo).Length
  if ($b -ge 1MB) { return '{0:N1} MB' -f ($b / 1MB) }
  return '{0:N0} KB' -f [math]::Max(1, $b / 1KB)
}

# =============================================================================
# Acciones
# =============================================================================
function Invoke-Configurar {
  Write-Host ""
  Write-Host "Supabase de '$Base' -> Connect -> 'Session pooler' -> copia la URI y cambia [YOUR-PASSWORD]"
  Write-Host "por la clave de la base. Pégala aquí (no se verá mientras la pegas):"
  $seguro = Read-Host -AsSecureString 'Cadena de conexión'
  $texto = ConvertTo-TextoPlano $seguro
  $con = ConvertFrom-CadenaConexion $texto

  # Regla: producción y prueba nunca pueden ser la misma base
  $otra = 'prueba'
  if ($Base -eq 'prueba') { $otra = 'produccion' }
  if (Test-Path (Get-ArchivoConexion $otra)) {
    $conOtra = $null
    try { $conOtra = Get-Conexion $otra } catch { }
    if ($conOtra -and $conOtra.Proyecto -eq $con.Proyecto) {
      throw "Ese proyecto ($($con.Proyecto)) ya está guardado como '$otra'. Revisa que copiaste la cadena del proyecto correcto."
    }
  }

  Write-Host ""
  Write-Host "Proyecto de Supabase: $($con.Proyecto)   Servidor: $($con.Servidor)"
  $confirma = Read-Host "Escribe $($Base.ToUpper()) para confirmar que es la base de $Base"
  if ($confirma -cne $Base.ToUpper()) { throw 'No se guardó nada.' }

  if (Test-Docker) {
    Write-Paso 'Probando la conexión (solo lee)...'
    $r = Invoke-Pg "postgres:$($REGLAS.VersionMinima)-alpine" $con $null @('psql', '-AtX', '-c', 'select 1')
    if ($r.Codigo -ne 0) {
      throw "No se pudo conectar: $(($r.Salida | Select-Object -Last 3) -join ' ')"
    }
    Write-Bien 'La conexión funciona.'
  } else {
    Write-Aviso 'Docker Desktop está cerrado: no se probó la conexión (se probará en el primer respaldo).'
  }
  Save-Conexion $Base $texto
  Write-Bien "Guardada y cifrada para tu usuario de Windows en $(Get-ArchivoConexion $Base)"
}

function Invoke-Respaldar {
  $dirBase = Join-Path $Carpeta $Base
  Assert-FueraDelProyecto $dirBase
  New-Item -ItemType Directory -Force -Path $dirBase | Out-Null
  if ($Desatendido) {
    try { Start-Transcript -Path (Join-Path $dirBase 'respaldo.log') -Append | Out-Null } catch { }
  }
  $dir = $null
  $avisos = @()
  $lineas = @()
  try {
    Assert-Docker -Arrancar:$Desatendido
    $con = Get-Conexion $Base

    $nombre = '{0}_{1}' -f (Get-Date -Format 'yyyy-MM-dd_HHmm'), $Etiqueta
    $dir = Join-Path $dirBase $nombre
    if (Test-Path $dir) { throw "Ya hay un respaldo de este minuto ($nombre). Espera un minuto." }
    New-Item -ItemType Directory -Path $dir | Out-Null
    Write-Paso "Respaldo de '$Base' en $dir"

    # 1. Versión de la base y cuántas filas hay (para comparar al probar el respaldo)
    Write-Paso 'Leyendo la versión y los totales (solo lee)...'
    $sql = "select 'version|' || current_setting('server_version_num') union all " +
           "select 'usuarios|' || count(*) from public.usuarios union all " +
           "select 'canchas|' || count(*) from public.canchas union all " +
           "select 'reservas|' || count(*) from public.reservas union all " +
           "select 'movimientos_saldo|' || count(*) from public.movimientos_saldo union all " +
           "select 'cuentas|' || count(*) from auth.users"
    $r = Invoke-Pg "postgres:$($REGLAS.VersionMinima)-alpine" $con $null @('psql', '-AtX', '-v', 'ON_ERROR_STOP=1', '-c', $sql)
    if ($r.Codigo -ne 0) { throw "No se pudo leer la base: $(($r.Salida | Select-Object -Last 3) -join ' ')" }
    $datos = @{}
    foreach ($l in $r.Salida) { $p = $l -split '\|', 2; if ($p.Count -eq 2) { $datos[$p[0].Trim()] = $p[1].Trim() } }
    if (-not $datos.ContainsKey('version')) { throw "La base no respondió como se esperaba: $($r.Salida -join ' ')" }
    $versionNum = [int] $datos['version']
    $mayor = [math]::Floor($versionNum / 10000)
    $imagen = "postgres:$([math]::Max($mayor, $REGLAS.VersionMinima))-alpine"
    $filas = 'usuarios={0} canchas={1} reservas={2} movimientos_saldo={3} cuentas={4}' -f `
      $datos['usuarios'], $datos['canchas'], $datos['reservas'], $datos['movimientos_saldo'], $datos['cuentas']

    # 2. Las tres partes
    $partes = @(
      @{ Archivo = 'app.dump'; Obligatoria = $true; Que = 'tablas y datos de EasyFut (public y vistas)'
         Comando = @('pg_dump', '-Fc', '-n', 'public', '-n', 'vistas', '-f', '/respaldo/app.dump'); Debe = 'TABLE DATA public reservas' },
      @{ Archivo = 'cuentas.dump'; Obligatoria = $true; Que = 'cuentas: auth.users y auth.identities'
         Comando = @('pg_dump', '-Fc', '--data-only', '-t', 'auth.users', '-t', 'auth.identities', '-f', '/respaldo/cuentas.dump'); Debe = 'TABLE DATA auth users' },
      @{ Archivo = 'archivos.dump'; Obligatoria = $false; Que = 'lista de fotos: storage.buckets y storage.objects (las fotos no)'
         Comando = @('pg_dump', '-Fc', '--data-only', '-t', 'storage.buckets', '-t', 'storage.objects', '-f', '/respaldo/archivos.dump'); Debe = $null }
    )
    foreach ($p in $partes) {
      Write-Paso "Guardando $($p.Archivo): $($p.Que)..."
      $r = Invoke-Pg $imagen $con $dir $p.Comando
      $ruta = Join-Path $dir $p.Archivo
      $fallo = $null
      if ($r.Codigo -ne 0 -or -not (Test-Path $ruta) -or (Get-Item $ruta).Length -eq 0) {
        $fallo = "falló: $(($r.Salida | Select-Object -Last 3) -join ' ')"
      } else {
        # Regla: cada archivo se revisa leyéndolo de nuevo
        $v = Invoke-Pg $imagen $null $dir @('pg_restore', '--list', "/respaldo/$($p.Archivo)") -SoloLectura
        if ($v.Codigo -ne 0) { $fallo = 'no se pudo leer de nuevo (archivo dañado)' }
        elseif ($p.Debe -and -not ($v.Salida -match [regex]::Escape($p.Debe))) { $fallo = "no tiene $($p.Debe)" }
      }
      if ($fallo) {
        if ($p.Obligatoria) { throw "$($p.Archivo) $fallo" }
        $avisos += "$($p.Archivo) $fallo"
        Write-Aviso "$($p.Archivo) $fallo"
        if (Test-Path $ruta) { Remove-Item $ruta -Force }
        continue
      }
      $hash = (Get-FileHash -Path $ruta -Algorithm SHA256).Hash.ToLower()
      $lineas += ('  {0,-14} {1,9}  sha256 {2}' -f $p.Archivo, (Get-Tamano $ruta), $hash)
      Write-Bien "$($p.Archivo) ($(Get-Tamano $ruta))"
    }

    $leeme = @(
      'Respaldo de EasyFut'
      "Base: $Base (proyecto $($con.Proyecto))"
      "Fecha: $(Get-Date -Format 'yyyy-MM-dd HH:mm') (hora de esta PC)"
      "Etiqueta: $Etiqueta"
      "Postgres: $mayor ($versionNum) - herramienta $imagen"
      "Filas al respaldar: $filas"
      'Archivos:'
    ) + $lineas + @(
      "Avisos: $(if ($avisos.Count) { $avisos -join ' | ' } else { 'ninguno' })"
      'Tiene datos personales (correos, celulares, claves cifradas): no lo compartas ni lo subas a GitHub.'
      'Cómo restaurar: docs/respaldos.md'
      'Resultado: completo'
    )
    Set-Content -Path (Join-Path $dir 'LEEME.txt') -Value $leeme -Encoding UTF8
    Write-Bien "Respaldo completo: $dir"
    Write-Host "   Filas: $filas"

    # 3. Regla de cuántos se guardan (solo después de un respaldo bueno)
    Write-Paso 'Aplicando la regla de cuántos se guardan...'
    Invoke-Limpieza $dirBase
    Write-Host ""
    Write-Host 'Recuerda: el primer lunes de cada mes, copia el respaldo más reciente a un USB o disco externo.'
  } catch {
    if ($dir -and (Test-Path $dir)) {
      Set-Content -Path (Join-Path $dir 'LEEME.txt') -Encoding UTF8 -Value @(
        'Respaldo de EasyFut'
        "Base: $Base"
        "Fecha: $(Get-Date -Format 'yyyy-MM-dd HH:mm')"
        "Etiqueta: $Etiqueta"
        "Error: $($_.Exception.Message)"
        'Resultado: incompleto (no sirve; se borra solo a los 7 días)'
      )
    }
    Write-Host "ERROR: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host 'No se borró ningún respaldo anterior.'
    exit 1
  } finally {
    if ($Desatendido) { try { Stop-Transcript | Out-Null } catch { } }
  }
}

# Regla: un respaldo que nunca se probó no cuenta. Lo restaura en una base temporal de esta
# PC (Docker), compara las filas con las de producción al respaldar y borra la base temporal.
function Invoke-Probar {
  $dirBase = Join-Path $Carpeta $Base
  if ($Ruta) {
    $dir = (Resolve-Path $Ruta).Path
  } else {
    $ultimo = @(Get-Respaldos $dirBase | Where-Object { $_.Completo }) | Select-Object -First 1
    if (-not $ultimo) { throw "No hay respaldos completos de '$Base' en $dirBase." }
    $dir = $ultimo.Ruta
  }
  $leeme = Get-Content -Path (Join-Path $dir 'LEEME.txt') -Raw -Encoding UTF8
  if ($leeme -notmatch '(?m)^Resultado: completo') { throw "Ese respaldo está incompleto: no sirve." }
  $mayor = [int] ([regex]::Match($leeme, '(?m)^Postgres: (\d+)').Groups[1].Value)
  $imagen = "postgres:$([math]::Max($mayor, $REGLAS.VersionMinima))-alpine"
  $esperado = @{}
  foreach ($m in [regex]::Matches($leeme, '(\w+)=(\d+)')) { $esperado[$m.Groups[1].Value] = [int] $m.Groups[2].Value }

  Assert-Docker
  Write-Paso "Probando $dir"
  Invoke-Nativo 'docker' @('rm', '-f', $CONTENEDOR_PRUEBA) | Out-Null
  $clave = [guid]::NewGuid().ToString('N')
  $informe = @("Prueba de restauración: $(Get-Date -Format 'yyyy-MM-dd HH:mm')", "Respaldo: $dir")
  $bien = $false
  try {
    $r = Invoke-Nativo 'docker' @('run', '-d', '--name', $CONTENEDOR_PRUEBA, '-e', "POSTGRES_PASSWORD=$clave", '-v', "$($dir):/respaldo:ro", $imagen)
    if ($r.Codigo -ne 0) { throw "No se pudo crear la base temporal: $($r.Salida -join ' ')" }
    Write-Paso 'Esperando la base temporal...'
    $lista = $false
    for ($i = 0; $i -lt 40; $i++) {
      Start-Sleep -Seconds 2
      if ((Invoke-Nativo 'docker' @('exec', $CONTENEDOR_PRUEBA, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres', '-q')).Codigo -eq 0) { $lista = $true; break }
    }
    if (-not $lista) { throw 'La base temporal no arrancó.' }

    # Lo mínimo de Supabase que el respaldo necesita para cargarse (roles, auth.uid, extensiones)
    $base0 = 'create role anon nologin; create role authenticated nologin; create role service_role nologin; ' +
             'create role supabase_auth_admin nologin; create role authenticator nologin; create role supabase_admin nologin; ' +
             'create schema auth; create schema extensions; ' +
             'create extension if not exists btree_gist; create extension if not exists pgcrypto with schema extensions; ' +
             'create table auth.users (id uuid primary key, email text, phone text, created_at timestamptz, updated_at timestamptz, ' +
             'last_sign_in_at timestamptz, email_confirmed_at timestamptz, phone_confirmed_at timestamptz, ' +
             'raw_user_meta_data jsonb, raw_app_meta_data jsonb, banned_until timestamptz, deleted_at timestamptz); ' +
             "create function auth.uid() returns uuid language sql stable as 'select null::uuid'; " +
             "create function auth.role() returns text language sql stable as 'select null::text'; " +
             "create function auth.jwt() returns jsonb language sql stable as 'select null::jsonb';"
    Invoke-Nativo 'docker' @('exec', $CONTENEDOR_PRUEBA, 'psql', '-q', '-U', 'postgres', '-c', $base0) | Out-Null

    Write-Paso 'Restaurando app.dump en la base temporal...'
    $r = Invoke-Nativo 'docker' @('exec', $CONTENEDOR_PRUEBA, 'pg_restore', '-U', 'postgres', '-d', 'postgres', '--no-owner', '--no-privileges', '/respaldo/app.dump')
    $errores = @($r.Salida | Where-Object { $_ -match 'error:' })
    $informe += "Avisos al restaurar (normales: piezas propias de Supabase que la base temporal no tiene): $($errores.Count)"

    $sql = "select 'usuarios|' || count(*) from public.usuarios union all " +
           "select 'canchas|' || count(*) from public.canchas union all " +
           "select 'reservas|' || count(*) from public.reservas union all " +
           "select 'movimientos_saldo|' || count(*) from public.movimientos_saldo"
    $r = Invoke-Nativo 'docker' @('exec', $CONTENEDOR_PRUEBA, 'psql', '-U', 'postgres', '-AtX', '-c', $sql)
    if ($r.Codigo -ne 0) { throw "No se pudieron contar las filas restauradas: $($r.Salida -join ' ')" }
    $bien = $true
    foreach ($l in $r.Salida) {
      $p = $l -split '\|', 2
      if ($p.Count -ne 2) { continue }
      $tabla = $p[0].Trim(); $n = [int] $p[1].Trim()
      $e = $null
      if ($esperado.ContainsKey($tabla)) { $e = $esperado[$tabla] }
      if ($null -ne $e -and $n -eq $e) {
        Write-Bien "$tabla : $n filas (igual que al respaldar)"
        $informe += "OK $tabla $n"
      } else {
        $bien = $false
        Write-Host "XX $tabla : $n filas, se esperaban $e" -ForegroundColor Red
        $informe += "XX $tabla $n (se esperaban $e)"
      }
    }

    foreach ($a in @('cuentas.dump', 'archivos.dump')) {
      if (-not (Test-Path (Join-Path $dir $a))) { continue }
      $v = Invoke-Nativo 'docker' @('exec', $CONTENEDOR_PRUEBA, 'pg_restore', '--list', "/respaldo/$a")
      if ($v.Codigo -eq 0) { Write-Bien "$a se lee bien"; $informe += "OK $a se lee" }
      else { $bien = $false; Write-Host "XX $a no se puede leer" -ForegroundColor Red; $informe += "XX $a no se lee" }
    }
    if ($errores.Count) { $informe += ''; $informe += 'Detalle de los avisos:'; $informe += ($errores | Select-Object -First 60) }
  } finally {
    Invoke-Nativo 'docker' @('rm', '-f', $CONTENEDOR_PRUEBA) | Out-Null
  }
  $resultado = 'FALLÓ: revisa el respaldo y haz uno nuevo'
  if ($bien) { $resultado = 'sirve' }
  $informe = @($informe[0], $informe[1], "Resultado: $resultado") + $informe[2..($informe.Count - 1)]
  Set-Content -Path (Join-Path $dir 'prueba-restauracion.txt') -Value $informe -Encoding UTF8
  if ($bien) { Write-Bien 'El respaldo sirve: se restauró completo. La base temporal ya se borró.' }
  else { Write-Host 'El respaldo NO pasó la prueba. Haz uno nuevo y avísame.' -ForegroundColor Red; exit 1 }
}

function Show-Lista {
  $dirBase = Join-Path $Carpeta $Base
  $plan = @(Get-Retencion (Get-Respaldos $dirBase) (Get-Date))
  Write-Host "Respaldos de '$Base' en $dirBase"
  if (-not $plan.Count) { Write-Host '   (ninguno)' }
  foreach ($r in $plan) {
    $estado = 'completo  '
    if (-not $r.Completo) { $estado = 'INCOMPLETO' }
    $destino = 'se guarda'
    if (-not $r.Guardar) { $destino = 'se borrará en el próximo respaldo' }
    Write-Host ('   {0}  {1}  {2}: {3}' -f $r.Nombre, $estado, $destino, $r.Razon)
  }
  Test-UltimoReciente $dirBase
}

# Tarea de Windows: cada lunes a las 10:00 (si la PC estaba apagada, apenas se prenda)
function Invoke-Programar {
  Assert-FueraDelProyecto (Join-Path $Carpeta $Base)
  $null = Get-Conexion $Base
  $ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $argumentos = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PSCommandPath`" -Base $Base -Etiqueta semanal -Desatendido -Carpeta `"$Carpeta`""
  $accion = New-ScheduledTaskAction -Execute $ps -Argument $argumentos
  $cuando = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday -At '10:00'
  $ajustes = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 1)
  $nombre = "EasyFut respaldo semanal ($Base)"
  Register-ScheduledTask -TaskName $nombre -Action $accion -Trigger $cuando -Settings $ajustes -Force `
    -Description 'Respaldo semanal de la base de EasyFut (scripts\respaldo.ps1). Guía: docs\respaldos.md' | Out-Null
  Write-Bien "Tarea '$nombre' creada: cada lunes a las 10:00 (o apenas prendas la PC)."
  Write-Host "   Registro de cada corrida: $(Join-Path (Join-Path $Carpeta $Base) 'respaldo.log')"
  Write-Host "   Para quitarla: Unregister-ScheduledTask -TaskName '$nombre'"
}

# Descifra los .gpg de un respaldo bajado de la nube (repositorio privado easyfut-respaldos) con la
# CLAVE_CIFRADO y compara cada archivo con la huella anotada en su LEEME.txt
function Find-Gpg {
  $c = Get-Command gpg -ErrorAction SilentlyContinue
  if ($c) { return $c.Source }
  foreach ($p in @("$env:ProgramFiles\Git\usr\bin\gpg.exe", "$env:LOCALAPPDATA\Programs\Git\usr\bin\gpg.exe")) {
    if (Test-Path $p) { return $p }
  }
  throw 'No encontré gpg. Instala Git para Windows (git-scm.com): ya lo trae.'
}

function Invoke-Descifrar {
  $dir = (Resolve-Path $Ruta).Path
  Assert-FueraDelProyecto $dir
  $gpg = Find-Gpg
  $archivos = @(Get-ChildItem -Path $dir -Filter '*.dump.gpg' -File)
  if (-not $archivos.Count) { throw "No hay archivos .dump.gpg en $dir. Bájalos del release." }
  $leeme = ''
  if (Test-Path (Join-Path $dir 'LEEME.txt')) { $leeme = Get-Content -Path (Join-Path $dir 'LEEME.txt') -Raw -Encoding UTF8 }
  else { Write-Aviso 'Falta LEEME.txt: bájalo también (sin él no se comparan las huellas ni sirve -Probar).' }
  $clave = ConvertTo-TextoPlano (Read-Host -AsSecureString 'CLAVE_CIFRADO')
  # .NET abre la entrada de gpg con la codificación de la consola y, si es UTF-8, le escribe primero
  # una marca invisible (BOM) que cambia la clave: mientras dura, UTF-8 sin esa marca
  $codificacion = [Console]::InputEncoding
  try { [Console]::InputEncoding = New-Object Text.UTF8Encoding $false } catch { }
  try {
    foreach ($a in $archivos) {
      $destino = Join-Path $dir ($a.Name -replace '\.gpg$', '')
      # La clave va por la entrada estándar de gpg: nunca en la línea de comandos ni en un archivo
      $info = New-Object Diagnostics.ProcessStartInfo
      $info.FileName = $gpg
      $info.Arguments = "--batch --yes --quiet --pinentry-mode loopback --passphrase-fd 0 --output `"$destino`" --decrypt `"$($a.FullName)`""
      $info.UseShellExecute = $false
      $info.RedirectStandardInput = $true
      $info.RedirectStandardError = $true
      $proc = [Diagnostics.Process]::Start($info)
      $bytes = (New-Object Text.UTF8Encoding $false).GetBytes($clave + "`n")
      $proc.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length)
      $proc.StandardInput.BaseStream.Flush()
      $proc.StandardInput.Close()
      [Array]::Clear($bytes, 0, $bytes.Length)
      $null = $proc.StandardError.ReadToEnd()
      $proc.WaitForExit()
      if ($proc.ExitCode -ne 0) {
        if (Test-Path $destino) { Remove-Item $destino -Force }
        throw "No se pudo descifrar $($a.Name): la clave no es esa o el archivo está dañado."
      }
      $hash = (Get-FileHash -Path $destino -Algorithm SHA256).Hash.ToLower()
      $m = [regex]::Match($leeme, [regex]::Escape($a.Name) + '[^\r\n]*sha256 sin cifrar ([0-9a-f]{64})')
      if ($m.Success -and $m.Groups[1].Value -ne $hash) {
        Remove-Item $destino -Force
        throw "$($a.Name): lo descifrado no coincide con la huella del LEEME (archivo dañado)."
      }
      $estado = 'sin huella en el LEEME para comparar'
      if ($m.Success) { $estado = 'igual a la huella del LEEME' }
      Write-Bien "$($a.Name) -> $(Split-Path $destino -Leaf) ($estado)"
    }
  } finally {
    $clave = $null
    try { [Console]::InputEncoding = $codificacion } catch { }
  }
  Write-Host "Para probarlo: powershell -ExecutionPolicy Bypass -File scripts\respaldo.ps1 -Probar -Ruta `"$dir`""
  Write-Host 'Al terminar, borra los .dump de esa carpeta: son los datos sin protección.'
}

# Cargado con ". .\scripts\respaldo.ps1" (pruebas): solo las funciones
if ($MyInvocation.InvocationName -eq '.') { return }

try {
  switch ($PSCmdlet.ParameterSetName) {
    'Configurar' { Invoke-Configurar }
    'Probar' { Invoke-Probar }
    'Lista' { Show-Lista }
    'Programar' { Invoke-Programar }
    'Descifrar' { Invoke-Descifrar }
    default { Invoke-Respaldar }
  }
} catch {
  Write-Host "ERROR: $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
