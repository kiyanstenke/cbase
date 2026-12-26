import Foundation
import SwiftUI
import UIKit
import UserNotifications

extension Notification.Name {
    static let cbasePushToken = Notification.Name("cbase.push-token")
    static let cbasePushOpened = Notification.Name("cbase.push-opened")
    static let cbasePushRegistrationFailed = Notification.Name("cbase.push-registration-failed")
}

/// Thin UIKit bridge: SwiftUI owns the session state, but the UIApplicationDelegate receives the
/// device token issued by APNs and reactions to system notifications.
final class CbaseAppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        // The keyboard announcer listens from launch (Chat/ChatStageController.swift): a chat stage created after the
        // last keyboard notification must know its position, or it falls back to the guide.
        KeyboardAnnouncement.shared.start()
        return true
    }

    /// A keyboard of another maker could read along what is typed into the vault: while a page or sheet of it is up, only the one of iOS is allowed.
    /// Not tried with a real one: the simulator loads none, and iOS may keep its first answer until the app starts anew. Hidden password fields don't depend on it.
    func application(_ application: UIApplication, shouldAllowExtensionPointIdentifier point: UIApplication.ExtensionPointIdentifier) -> Bool {
        point != .keyboard || !VaultCover.shared.vaultOnScreen
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        let token = deviceToken.map { String(format: "%02x", $0) }.joined()
        NotificationCenter.default.post(name: .cbasePushToken, object: token)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .cbasePushRegistrationFailed, object: error.localizedDescription)
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        // In the foreground SSE and the bell update the UI — but ONLY for the chat that is on screen. A question from
        // another conversation must still reach the user, so the banner is not suppressed wholesale; the comparison
        // with that chat decides (`BoardJump.banner`). Every push carries `chatId`.
        let info = notification.request.content.userInfo
        let chatId = (info["chatId"] as? String) ?? "", boardEntry = info["boardEntry"] as? String
        Task { @MainActor in
            completionHandler(BoardJump.banner(chatId: chatId, openChat: PushNotifications.chatOnScreen(), boardEntry: boardEntry) ? [.banner, .sound] : [])
        }
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let payload = response.notification.request.content.userInfo
        Task { @MainActor in
            PushNotifications.pendingPayload = payload
            NotificationCenter.default.post(name: .cbasePushOpened, object: nil, userInfo: payload)
            completionHandler()
        }
    }
}

enum PushNotifications {
    /// Stable across token changes; lets the gateway remove exactly THIS installation on
    /// logout. Apple says the APNs token itself must not be cached locally.
    static let installationID: String = {
        let key = "cbase.mobile.push-installation"
        if let existing = UserDefaults.standard.string(forKey: key), !existing.isEmpty { return existing }
        let created = UUID().uuidString.lowercased()
        UserDefaults.standard.set(created, forKey: key)
        return created
    }()

    #if DEBUG
    static let environment = "sandbox"
    #else
    static let environment = "production"
    #endif

    @MainActor static var pendingPayload: [AnyHashable: Any]? = launchPayload

    /// A UI test cannot tap a notification: it starts the app with the payload of one (JSON). Not in a release build.
    private static var launchPayload: [AnyHashable: Any]? {
        #if DEBUG
        guard let raw = ProcessInfo.processInfo.environment["CBASE_OPENED_PUSH"] else { return nil }
        return try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any]
        #else
        return nil
        #endif
    }

    /// Which chat is on screen right now — answered by AppState (`chatOnScreen`), asked when a notification arrives: a value kept here
    /// went on naming the chat after the person had left it for another tab.
    @MainActor static var chatOnScreen: () -> String? = { nil }

    @MainActor
    static func activate() async {
        let center = UNUserNotificationCenter.current()
        var settings = await center.notificationSettings()
        if settings.authorizationStatus == .notDetermined {
            _ = try? await center.requestAuthorization(options: [.alert, .sound, .badge])
            settings = await center.notificationSettings()
        }
        guard settings.authorizationStatus == .authorized
                || settings.authorizationStatus == .provisional
                || settings.authorizationStatus == .ephemeral else { return }
        UIApplication.shared.registerForRemoteNotifications()
    }

    @MainActor
    static func takePendingPayload() -> [AnyHashable: Any]? {
        defer { pendingPayload = nil }
        return pendingPayload
    }
}

struct PushDeviceRegistration: Codable, Sendable {
    let installationId: String
    let token: String
    let environment: String
    let locale: String
}

struct PushDeviceRemoval: Codable, Sendable {
    let installationId: String
}
