@preconcurrency import CoreBluetooth
import DroidKit
import Observation

/// Finds droids, connects to one, and keeps it connected.
@MainActor @Observable final class Bluetooth: NSObject {
    enum State: Equatable {
        case idle, scanning, connecting(String), reconnecting(String), connected(String)
        case unavailable(String), failed(String)
    }

    struct Found: Identifiable, Equatable {
        let id: UUID
        let name: String
        let kind: DroidKind
        var signal: Int
    }

    private(set) var state = State.idle
    private(set) var found: [Found] = []

    @ObservationIgnored var onReady: ((DroidLink, String, DroidKind) -> Void)?
    @ObservationIgnored var onLost: (() -> Void)?

    @ObservationIgnored private var central: CBCentralManager?
    @ObservationIgnored private var peripherals: [UUID: CBPeripheral] = [:]
    @ObservationIgnored private var current: CBPeripheral?
    @ObservationIgnored private var currentName = ""
    @ObservationIgnored private var link: Link?
    @ObservationIgnored private var unlock: CBCharacteristic?
    @ObservationIgnored private var api: CBCharacteristic?
    @ObservationIgnored private var timeout: Task<Void, Never>?
    @ObservationIgnored private var wantsScan = false

    private static let apiService = CBUUID(string: "00010001-574F-4F20-5370-6865726F2121")
    private static let apiCharacteristic = CBUUID(string: "00010002-574F-4F20-5370-6865726F2121")
    private static let unlockService = CBUUID(string: "00020001-574F-4F20-5370-6865726F2121")
    private static let unlockCharacteristic = CBUUID(string: "00020005-574F-4F20-5370-6865726F2121")
    /// The droid ignores everything until it is sent this phrase.
    private static let unlockPhrase = Data("usetheforce...band".utf8)

    /// Asks for Bluetooth permission the first time it is called.
    func scan() {
        wantsScan = true
        guard let central else {
            central = CBCentralManager(delegate: self, queue: .main)
            return
        }
        guard central.state == .poweredOn else { return }
        switch state {
        case .connecting, .reconnecting, .connected: return
        default: break
        }
        found = []
        state = .scanning
        // Droids are recognised by name, because they do not reliably advertise their services.
        central.scanForPeripherals(withServices: nil, options: [CBCentralManagerScanOptionAllowDuplicatesKey: true])
    }

    func stopScan() {
        wantsScan = false
        central?.stopScan()
        if state == .scanning { state = .idle }
    }

    func connect(_ droid: Found) {
        guard let central, let peripheral = peripherals[droid.id] else { return }
        if let current, current !== peripheral { central.cancelPeripheralConnection(current) }
        central.stopScan()
        current = peripheral
        currentName = droid.name
        state = .connecting(droid.name)
        peripheral.delegate = self
        central.connect(peripheral)
        startTimeout()
    }

    func disconnect() {
        timeout?.cancel()
        let peripheral = current
        forget()
        if let peripheral { central?.cancelPeripheralConnection(peripheral) }
        if case .unavailable = state { return }
        state = .idle
    }

    private func startTimeout() {
        timeout?.cancel()
        timeout = Task { [weak self] in
            try? await Task.sleep(for: .seconds(15))
            guard !Task.isCancelled else { return }
            self?.fail("The droid did not answer. Set it on its charger for a moment to wake it, close other apps that may be connected to it, and try again.")
        }
    }

    private func fail(_ reason: String) {
        disconnect()
        state = .failed(reason)
    }

    private func forget() {
        let wasReady = link != nil
        current = nil
        link = nil
        unlock = nil
        api = nil
        if wasReady { onLost?() }
    }

    /// Sends packets in pieces of 20 bytes, the most the droid accepts in one write.
    private final class Link: DroidLink {
        var onReceive: (([UInt8]) -> Void)?
        private let peripheral: CBPeripheral
        private let characteristic: CBCharacteristic
        init(_ peripheral: CBPeripheral, _ characteristic: CBCharacteristic) {
            self.peripheral = peripheral
            self.characteristic = characteristic
        }
        func write(_ bytes: [UInt8]) {
            for i in stride(from: 0, to: bytes.count, by: 20) {
                peripheral.writeValue(Data(bytes[i..<min(i + 20, bytes.count)]), for: characteristic, type: characteristic.preferredWrite)
            }
        }
    }
}

private extension CBCharacteristic {
    var preferredWrite: CBCharacteristicWriteType { properties.contains(.write) ? .withResponse : .withoutResponse }
}

extension Bluetooth: @preconcurrency CBCentralManagerDelegate {
    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        switch central.state {
        case .poweredOn:
            if case .unavailable = state { state = .idle }
            if wantsScan { scan() }
        case .unauthorized: lose("Bluetooth is not allowed for this app. Turn it on in Settings > Apps > Astro Remote.")
        case .poweredOff: lose("Bluetooth is off. Turn it on in Settings or Control Center.")
        case .unsupported: lose("This device has no Bluetooth. Demo mode still works.")
        default: break
        }
    }

    private func lose(_ reason: String) {
        timeout?.cancel()
        forget()
        found = []
        state = .unavailable(reason)
    }

    func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral, advertisementData: [String: Any], rssi: NSNumber) {
        let advertised = advertisementData[CBAdvertisementDataLocalNameKey] as? String
        guard let name = advertised ?? peripheral.name, let kind = DroidKind(bluetoothName: name) else { return }
        peripherals[peripheral.identifier] = peripheral
        let signal = rssi.intValue
        if let index = found.firstIndex(where: { $0.id == peripheral.identifier }) {
            if signal < 0, abs(found[index].signal - signal) > 5 { found[index].signal = signal }
        } else {
            found.append(Found(id: peripheral.identifier, name: name, kind: kind, signal: signal))
        }
    }

    func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        guard peripheral === current else { return }
        startTimeout()
        peripheral.discoverServices([Self.unlockService, Self.apiService])
    }

    func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
        guard peripheral === current else { return }
        fail(error?.localizedDescription ?? "Could not connect.")
    }

    func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
        guard peripheral === current else { return } // expected: the user disconnected
        guard link != nil else { return fail("The droid hung up while connecting. Try again.") }
        let name = currentName
        timeout?.cancel()
        forget()
        // Out of range or asleep. This request waits until the droid is back.
        current = peripheral
        currentName = name
        state = .reconnecting(name)
        central.connect(peripheral)
    }
}

extension Bluetooth: @preconcurrency CBPeripheralDelegate {
    func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        guard peripheral === current else { return }
        if let error { return fail(error.localizedDescription) }
        for service in peripheral.services ?? [] {
            peripheral.discoverCharacteristics([Self.unlockCharacteristic, Self.apiCharacteristic], for: service)
        }
    }

    func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        guard peripheral === current, link == nil else { return }
        if let error { return fail(error.localizedDescription) }
        let hadBoth = unlock != nil && api != nil
        for characteristic in service.characteristics ?? [] {
            if characteristic.uuid == Self.unlockCharacteristic { unlock = characteristic }
            if characteristic.uuid == Self.apiCharacteristic { api = characteristic }
        }
        guard !hadBoth, let unlock, api != nil else { return }
        peripheral.writeValue(Self.unlockPhrase, for: unlock, type: unlock.preferredWrite)
        if unlock.preferredWrite == .withoutResponse { listen() }
    }

    func peripheral(_ peripheral: CBPeripheral, didWriteValueFor characteristic: CBCharacteristic, error: Error?) {
        guard peripheral === current, characteristic.uuid == Self.unlockCharacteristic else { return }
        if let error { return fail(error.localizedDescription) }
        listen()
    }

    private func listen() {
        guard let api else { return }
        current?.setNotifyValue(true, for: api)
    }

    func peripheral(_ peripheral: CBPeripheral, didUpdateNotificationStateFor characteristic: CBCharacteristic, error: Error?) {
        guard peripheral === current, characteristic.uuid == Self.apiCharacteristic, link == nil else { return }
        if let error { return fail(error.localizedDescription) }
        timeout?.cancel()
        let link = Link(peripheral, characteristic)
        self.link = link
        state = .connected(currentName)
        onReady?(link, currentName, DroidKind(bluetoothName: currentName) ?? .r2d2)
    }

    func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
        guard peripheral === current, characteristic.uuid == Self.apiCharacteristic, let data = characteristic.value else { return }
        link?.onReceive?([UInt8](data))
    }
}
