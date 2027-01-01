# C38 author browser inventory projection (ASCII only).
# Pure helpers: consume raw ProcessId/CommandLine in memory; emit only whitelisted fields.
# The raw command line is never returned, logged, or persisted by this file.

function ConvertTo-AuthorBrowserInventoryItem {
    [CmdletBinding()]
    param([AllowNull()]$Item)

    $processId = $null
    $commandLine = ''

    if ($null -ne $Item) {
        $pidProperty = $Item.PSObject.Properties['ProcessId']
        if ($null -ne $pidProperty -and $null -ne $pidProperty.Value) {
            $parsed = 0
            if ([int]::TryParse([string]$pidProperty.Value, [ref]$parsed)) {
                $processId = $parsed
            }
        }
        $commandProperty = $Item.PSObject.Properties['CommandLine']
        if ($null -ne $commandProperty -and $null -ne $commandProperty.Value) {
            $commandLine = [string]$commandProperty.Value
        }
    }

    $isHeadless = [bool]($commandLine -match '--headless')
    $isRemoteDebugging = [bool]($commandLine -match '--remote-debugging-port')
    $isChild = [bool]($commandLine -match '--type=')
    $isOccupying = [bool]($isHeadless -or $isRemoteDebugging)

    return [pscustomobject][ordered]@{
        pid               = $processId
        isHeadless        = $isHeadless
        isRemoteDebugging = $isRemoteDebugging
        isChild           = $isChild
        isOccupying       = $isOccupying
        blocksBrowser     = [bool]($isOccupying -and -not $isChild)
    }
}

function ConvertTo-AuthorBrowserInventory {
    [CmdletBinding()]
    param([AllowNull()][object[]]$Items)

    if ($null -eq $Items) { return @() }
    $projected = @()
    foreach ($item in $Items) {
        $projected += ConvertTo-AuthorBrowserInventoryItem -Item $item
    }
    return $projected
}
