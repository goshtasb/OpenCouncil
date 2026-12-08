# Council Round 2 of at most 2 — Session 20261115190505-review-pr

## Task (from the Operator)
Review this change before it ships.
Lead PM: write the brief and PRD that this change implies: what it is for, what it claims to do, and how we would know it works. Do not invent scope the diff does not show.
Chief Engineer: check every claim against the repository and the diff. Object, with file:line, wherever the change is wrong, incomplete, untested, or breaks something that depends on it.
Chief Architect: rule on whether it should ship as is.
Every seat: comments, docs and commit messages in this change that say behaviour is handled outside this repository are unverified claims. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review.

Your checkout is this branch with the change applied; it is the diff from main.
Files changed (18): app/assets/javascripts/discourse/components/dropdown-button.js.es6, app/assets/javascripts/discourse/controllers/topic-unsubscribe.js.es6, app/assets/javascripts/discourse/routes/app-route-map.js.es6, app/assets/javascripts/discourse/routes/topic-from-params.js.es6, app/assets/javascripts/discourse/routes/topic-unsubscribe.js.es6, app/assets/javascripts/discourse/templates/topic/unsubscribe.hbs, app/assets/javascripts/discourse/views/topic-unsubscribe.js.es6, app/assets/stylesheets/common/base/topic.scss, app/controllers/topics_controller.rb, app/mailers/user_notifications.rb, app/models/topic.rb, app/models/topic_user.rb, app/views/email/notification.html.erb, config/locales/client.en.yml, config/locales/server.en.yml, config/routes.rb, lib/email/message_builder.rb, spec/components/email/message_builder_spec.rb

```diff
diff --git a/app/assets/javascripts/discourse/components/dropdown-button.js.es6 b/app/assets/javascripts/discourse/components/dropdown-button.js.es6
index 3747452..99d211b 100644
--- a/app/assets/javascripts/discourse/components/dropdown-button.js.es6
+++ b/app/assets/javascripts/discourse/components/dropdown-button.js.es6
@@ -24,8 +24,11 @@ export default Ember.Component.extend(StringBuffer, {
   }.on('willDestroyElement'),
 
   renderString(buffer) {
+    const title = this.get('title');
+    if (title) {
+      buffer.push("<h4 class='title'>" + title + "</h4>");
+    }
 
-    buffer.push("<h4 class='title'>" + this.get('title') + "</h4>");
     buffer.push("<button class='btn standard dropdown-toggle' data-toggle='dropdown'>");
     buffer.push(this.get('text'));
     buffer.push("</button>");
diff --git a/app/assets/javascripts/discourse/controllers/topic-unsubscribe.js.es6 b/app/assets/javascripts/discourse/controllers/topic-unsubscribe.js.es6
new file mode 100644
index 0000000..c486b94
--- /dev/null
+++ b/app/assets/javascripts/discourse/controllers/topic-unsubscribe.js.es6
@@ -0,0 +1,9 @@
+import ObjectController from "discourse/controllers/object";
+
+export default ObjectController.extend({
+
+  stopNotificiationsText: function() {
+    return I18n.t("topic.unsubscribe.stop_notifications", { title: this.get("model.fancyTitle") });
+  }.property("model.fancyTitle"),
+
+})
diff --git a/app/assets/javascripts/discourse/routes/app-route-map.js.es6 b/app/assets/javascripts/discourse/routes/app-route-map.js.es6
index 779822e..152aaba 100644
--- a/app/assets/javascripts/discourse/routes/app-route-map.js.es6
+++ b/app/assets/javascripts/discourse/routes/app-route-map.js.es6
@@ -10,6 +10,7 @@ export default function() {
     this.route('fromParamsNear', { path: '/:nearPost' });
   });
   this.resource('topicBySlug', { path: '/t/:slug' });
+  this.route('topicUnsubscribe', { path: '/t/:slug/:id/unsubscribe' });
 
   this.resource('discovery', { path: '/' }, function() {
     // top
diff --git a/app/assets/javascripts/discourse/routes/topic-from-params.js.es6 b/app/assets/javascripts/discourse/routes/topic-from-params.js.es6
index bfb8468..6de3d07 100644
--- a/app/assets/javascripts/discourse/routes/topic-from-params.js.es6
+++ b/app/assets/javascripts/discourse/routes/topic-from-params.js.es6
@@ -2,32 +2,32 @@
 export default Discourse.Route.extend({
 
   // Avoid default model hook
-  model: function(p) { return p; },
+  model(params) { return params; },
 
-  setupController: function(controller, params) {
+  setupController(controller, params) {
     params = params || {};
     params.track_visit = true;
-    var topic = this.modelFor('topic'),
-        postStream = topic.get('postStream');
 
-    var topicController = this.controllerFor('topic'),
-        topicProgressController = this.controllerFor('topic-progress'),
-        composerController = this.controllerFor('composer');
+    const self = this,
+          topic = this.modelFor('topic'),
+          postStream = topic.get('postStream'),
+          topicController = this.controllerFor('topic'),
+          topicProgressController = this.controllerFor('topic-progress'),
+          composerController = this.controllerFor('composer');
 
     // I sincerely hope no topic gets this many posts
     if (params.nearPost === "last") { params.nearPost = 999999999; }
 
-    var self = this;
     params.forceLoad = true;
-    postStream.refresh(params).then(function () {
 
+    postStream.refresh(params).then(function () {
       // TODO we are seeing errors where closest post is null and this is exploding
       // we need better handling and logging for this condition.
 
       // The post we requested might not exist. Let's find the closest post
-      var closestPost = postStream.closestPostForPostNumber(params.nearPost || 1),
-          closest = closestPost.get('post_number'),
-          progress = postStream.progressIndexOfPost(closestPost);
+      const closestPost = postStream.closestPostForPostNumber(params.nearPost || 1),
+            closest = closestPost.get('post_number'),
+            progress = postStream.progressIndexOfPost(closestPost);
 
       topicController.setProperties({
         'model.currentPost': closest,
@@ -43,6 +43,7 @@ export default Discourse.Route.extend({
       Ember.run.scheduleOnce('afterRender', function() {
         self.appEvents.trigger('post:highlight', closest);
       });
+
       Discourse.URL.jumpToPost(closest);
 
       if (topic.present('draft')) {
diff --git a/app/assets/javascripts/discourse/routes/topic-unsubscribe.js.es6 b/app/assets/javascripts/discourse/routes/topic-unsubscribe.js.es6
new file mode 100644
index 0000000..10e77c4
--- /dev/null
+++ b/app/assets/javascripts/discourse/routes/topic-unsubscribe.js.es6
@@ -0,0 +1,23 @@
+import PostStream from "discourse/models/post-stream";
+
+export default Discourse.Route.extend({
+  model(params) {
+    const topic = this.store.createRecord("topic", { id: params.id });
+    return PostStream.loadTopicView(params.id).then(json => {
+      topic.updateFromJson(json);
+      return topic;
+    });
+  },
+
+  afterModel(topic) {
+    // hide the notification reason text
+    topic.set("details.notificationReasonText", null);
+  },
+
+  actions: {
+    didTransition() {
+      this.controllerFor("application").set("showFooter", true);
+      return true;
+    }
+  }
+});
diff --git a/app/assets/javascripts/discourse/templates/topic/unsubscribe.hbs b/app/assets/javascripts/discourse/templates/topic/unsubscribe.hbs
new file mode 100644
index 0000000..d153867
--- /dev/null
+++ b/app/assets/javascripts/discourse/templates/topic/unsubscribe.hbs
@@ -0,0 +1,8 @@
+<div class="container">
+  <p>
+    {{{stopNotificiationsText}}}
+  </p>
+  <p>
+    {{i18n "topic.unsubscribe.change_notification_state"}} {{topic-notifications-button topic=model}}
+  </p>
+</div>
diff --git a/app/assets/javascripts/discourse/views/topic-unsubscribe.js.es6 b/app/assets/javascripts/discourse/views/topic-unsubscribe.js.es6
new file mode 100644
index 0000000..a846972
--- /dev/null
+++ b/app/assets/javascripts/discourse/views/topic-unsubscribe.js.es6
@@ -0,0 +1,3 @@
+export default Discourse.View.extend({
+  classNames: ["topic-unsubscribe"]
+});
diff --git a/app/assets/stylesheets/common/base/topic.scss b/app/assets/stylesheets/common/base/topic.scss
index 1870111..873278a 100644
--- a/app/assets/stylesheets/common/base/topic.scss
+++ b/app/assets/stylesheets/common/base/topic.scss
@@ -63,3 +63,15 @@
   // Top of bullet aligns with top of line - adjust line height to vertically align bullet.
   line-height: 0.8;
 }
+
+.topic-unsubscribe {
+  .notification-options {
+    display: inline-block;
+    .dropdown-toggle {
+      float: none;
+    }
+    .dropdown-menu {
+      bottom: initial;
+    }
+  }
+}
diff --git a/app/controllers/topics_controller.rb b/app/controllers/topics_controller.rb
index 88e30c3..01d960e 100644
--- a/app/controllers/topics_controller.rb
+++ b/app/controllers/topics_controller.rb
@@ -24,11 +24,12 @@ class TopicsController < ApplicationController
                                           :bulk,
                                           :reset_new,
                                           :change_post_owners,
-                                          :bookmark]
+                                          :bookmark,
+                                          :unsubscribe]
 
   before_filter :consider_user_for_promotion, only: :show
 
-  skip_before_filter :check_xhr, only: [:show, :feed]
+  skip_before_filter :check_xhr, only: [:show, :unsubscribe, :feed]
 
   def id_for_slug
     topic = Topic.find_by(slug: params[:slug].downcase)
@@ -94,6 +95,26 @@ class TopicsController < ApplicationController
     raise ex
   end
 
+  def unsubscribe
+    @topic_view = TopicView.new(params[:topic_id], current_user)
+
+    if slugs_do_not_match || (!request.format.json? && params[:slug].blank?)
+      return redirect_to @topic_view.topic.unsubscribe_url, status: 301
+    end
+
+    tu = TopicUser.find_by(user_id: current_user.id, topic_id: params[:topic_id])
+
+    if tu.notification_level > TopicUser.notification_levels[:regular]
+      tu.notification_level = TopicUser.notification_levels[:regular]
+    else
+      tu.notification_level = TopicUser.notification_levels[:muted]
+    end
+
+    tu.save!
+
+    perform_show_response
+  end
+
   def wordpress
     params.require(:best)
     params.require(:topic_id)
@@ -476,6 +497,7 @@ class TopicsController < ApplicationController
       format.html do
         @description_meta = @topic_view.topic.excerpt
         store_preloaded("topic_#{@topic_view.topic.id}", MultiJson.dump(topic_view_serializer))
+        render :show
       end
 
       format.json do
diff --git a/app/mailers/user_notifications.rb b/app/mailers/user_notifications.rb
index da27294..438e63f 100644
--- a/app/mailers/user_notifications.rb
+++ b/app/mailers/user_notifications.rb
@@ -292,6 +292,7 @@ class UserNotifications < ActionMailer::Base
       context: context,
       username: username,
       add_unsubscribe_link: true,
+      unsubscribe_url: post.topic.unsubscribe_url,
       allow_reply_by_email: allow_reply_by_email,
       use_site_subject: use_site_subject,
       add_re_to_subject: add_re_to_subject,
@@ -306,9 +307,7 @@ class UserNotifications < ActionMailer::Base
     }
 
     # If we have a display name, change the from address
-    if from_alias.present?
-      email_opts[:from_alias] = from_alias
-    end
+    email_opts[:from_alias] = from_alias if from_alias.present?
 
     TopicUser.change(user.id, post.topic_id, last_emailed_post_number: post.post_number)
 
diff --git a/app/models/topic.rb b/app/models/topic.rb
index 60ad4cc..30bd8fc 100644
--- a/app/models/topic.rb
+++ b/app/models/topic.rb
@@ -716,6 +716,10 @@ class Topic < ActiveRecord::Base
     url
   end
 
+  def unsubscribe_url
+    "#{url}/unsubscribe"
+  end
+
   def clear_pin_for(user)
     return unless user.present?
     TopicUser.change(user.id, id, cleared_pinned_at: Time.now)
diff --git a/app/models/topic_user.rb b/app/models/topic_user.rb
index 9876d0d..b900c9b 100644
--- a/app/models/topic_user.rb
+++ b/app/models/topic_user.rb
@@ -7,8 +7,9 @@ class TopicUser < ActiveRecord::Base
 
   scope :tracking, lambda { |topic_id|
     where(topic_id: topic_id)
-        .where("COALESCE(topic_users.notification_level, :regular) >= :tracking",
-                regular: TopicUser.notification_levels[:regular], tracking: TopicUser.notification_levels[:tracking])
+   .where("COALESCE(topic_users.notification_level, :regular) >= :tracking",
+     regular: TopicUser.notification_levels[:regular],
+     tracking: TopicUser.notification_levels[:tracking])
   }
 
   # Class methods
@@ -58,13 +59,9 @@ class TopicUser < ActiveRecord::Base
 
     def create_lookup(topic_users)
       topic_users = topic_users.to_a
-
       result = {}
       return result if topic_users.blank?
-
-      topic_users.each do |ftu|
-        result[ftu.topic_id] = ftu
-      end
+      topic_users.each { |ftu| result[ftu.topic_id] = ftu }
       result
     end
 
@@ -113,11 +110,9 @@ class TopicUser < ActiveRecord::Base
       end
 
       if attrs[:notification_level]
-        MessageBus.publish("/topic/#{topic_id}",
-                         {notification_level_change: attrs[:notification_level]}, user_ids: [user_id])
+        MessageBus.publish("/topic/#{topic_id}", { notification_level_change: attrs[:notification_level] }, user_ids: [user_id])
       end
 
-
     rescue ActiveRecord::RecordNotUnique
       # In case of a race condition to insert, do nothing
     end
@@ -127,7 +122,7 @@ class TopicUser < ActiveRecord::Base
       user_id = user.is_a?(User) ? user.id : topic
 
       now = DateTime.now
-      rows = TopicUser.where({topic_id: topic_id, user_id: user_id}).update_all({last_visited_at: now})
+      rows = TopicUser.where(topic_id: topic_id, user_id: user_id).update_all(last_visited_at: now)
       if rows == 0
         TopicUser.create(topic_id: topic_id, user_id: user_id, last_visited_at: now, first_visited_at: now)
       else
@@ -196,7 +191,7 @@ class TopicUser < ActiveRecord::Base
         end
 
         if before != after
-          MessageBus.publish("/topic/#{topic_id}", {notification_level_change: after}, user_ids: [user.id])
+          MessageBus.publish("/topic/#{topic_id}", { notification_level_change: after }, user_ids: [user.id])
         end
       end
 
@@ -220,7 +215,7 @@ class TopicUser < ActiveRecord::Base
                                    WHERE ftu.user_id = :user_id and ftu.topic_id = :topic_id)",
                   args)
 
-        MessageBus.publish("/topic/#{topic_id}", {notification_level_change: args[:new_status]}, user_ids: [user.id])
+        MessageBus.publish("/topic/#{topic_id}", { notification_level_change: args[:new_status] }, user_ids: [user.id])
       end
     end
 
diff --git a/app/views/email/notification.html.erb b/app/views/email/notification.html.erb
index c2292f6..bf5e286 100644
--- a/app/views/email/notification.html.erb
+++ b/app/views/email/notification.html.erb
@@ -1,31 +1,29 @@
 <div id='main' class=<%= classes %>>
 
-<%= render :partial => 'email/post', :locals => {:post => post} %>
+  <%= render partial: 'email/post', locals: { post: post } %>
 
-<% if context_posts.present? %>
-  <div class='footer'>
-    %{respond_instructions}
-  </div>
-  <hr>
-  <h4 class='.previous-discussion'><%= t "user_notifications.previous_discussion" %></h4>
+  <% if context_posts.present? %>
+    <div class='footer'>%{respond_instructions}</div>
+
+    <hr>
 
-  <% context_posts.each do |p| %>
-  <%= render :partial => 'email/post', :locals => {:post => p} %>
+    <h4 class='.previous-discussion'><%= t "user_notifications.previous_discussion" %></h4>
+
+    <% context_posts.each do |p| %>
+      <%= render partial: 'email/post', locals: { post: p } %>
+    <% end %>
   <% end %>
-<% end %>
 
-<hr>
+  <hr>
+
+  <div class='footer'>%{respond_instructions}</div>
+  <div class='footer'>%{unsubscribe_link}</div>
 
-<div class='footer'>
-%{respond_instructions}
-</div>
-<div class='footer'>
-%{unsubscribe_link}
-</div>
 </div>
+
 <div itemscope itemtype="http://schema.org/EmailMessage" style="display:none">
-    <div itemprop="action" itemscope itemtype="http://schema.org/ViewAction">
-        <link itemprop="url" href="<%= Discourse.base_url %><%= post.url  %>" />
-        <meta itemprop="name" content="<%= t 'read_full_topic' %>"/>
-    </div>
+  <div itemprop="action" itemscope itemtype="http://schema.org/ViewAction">
+    <link itemprop="url" href="<%= Discourse.base_url %><%= post.url  %>" />
+    <meta itemprop="name" content="<%= t 'read_full_topic' %>"/>
+  </div>
 </div>
diff --git a/config/locales/client.en.yml b/config/locales/client.en.yml
index c83886f..95a37b5 100644
--- a/config/locales/client.en.yml
+++ b/config/locales/client.en.yml
@@ -981,6 +981,9 @@ en:
         search: "There are no more search results."
 
     topic:
+      unsubscribe:
+        stop_notifications: "You will stop receiving notifications for <strong>{{title}}</strong>."
+        change_notification_state: "You can change your notification state"
       filter_to: "{{post_count}} posts in topic"
       create: 'New Topic'
       create_long: 'Create a new Topic'
@@ -1014,7 +1017,6 @@ en:
       new_posts:
         one: "there is 1 new post in this topic since you last read it"
         other: "there are {{count}} new posts in this topic since you last read it"
-
       likes:
         one: "there is 1 like in this topic"
         other: "there are {{count}} likes in this topic"
diff --git a/config/locales/server.en.yml b/config/locales/server.en.yml
index 7d10fb4..b919935 100644
--- a/config/locales/server.en.yml
+++ b/config/locales/server.en.yml
@@ -1849,7 +1849,10 @@ en:
       subject_template: "Downloading remote images disabled"
       text_body_template: "The `download_remote_images_to_local` setting was disabled because the disk space limit at `download_remote_images_threshold` was reached."
 
-  unsubscribe_link: "To unsubscribe from these emails, visit your [user preferences](%{user_preferences_url})."
+  unsubscribe_link: |
+    To unsubscribe from these emails, visit your [user preferences](%{user_preferences_url}).
+
+    To stop receiving notifications about this particular topic, [click here](%{unsubscribe_url}).
 
   subject_re: "Re: "
   subject_pm: "[PM] "
diff --git a/config/routes.rb b/config/routes.rb
index 1998644..d4f87ce 100644
--- a/config/routes.rb
+++ b/config/routes.rb
@@ -434,10 +434,12 @@ Discourse::Application.routes.draw do
   # Topic routes
   get "t/id_for/:slug" => "topics#id_for_slug"
   get "t/:slug/:topic_id/wordpress" => "topics#wordpress", constraints: {topic_id: /\d+/}
-  get "t/:slug/:topic_id/moderator-liked" => "topics#moderator_liked", constraints: {topic_id: /\d+/}
   get "t/:topic_id/wordpress" => "topics#wordpress", constraints: {topic_id: /\d+/}
-  get "t/:slug/:topic_id/summary" => "topics#show", defaults: {summary: true}, constraints: {topic_id: /\d+/, post_number: /\d+/}
-  get "t/:topic_id/summary" => "topics#show", constraints: {topic_id: /\d+/, post_number: /\d+/}
+  get "t/:slug/:topic_id/moderator-liked" => "topics#moderator_liked", constraints: {topic_id: /\d+/}
+  get "t/:slug/:topic_id/summary" => "topics#show", defaults: {summary: true}, constraints: {topic_id: /\d+/}
+  get "t/:slug/:topic_id/unsubscribe" => "topics#unsubscribe", constraints: {topic_id: /\d+/}
+  get "t/:topic_id/unsubscribe" => "topics#unsubscribe", constraints: {topic_id: /\d+/}
+  get "t/:topic_id/summary" => "topics#show", constraints: {topic_id: /\d+/}
   put "t/:slug/:topic_id" => "topics#update", constraints: {topic_id: /\d+/}
   put "t/:slug/:topic_id/star" => "topics#star", constraints: {topic_id: /\d+/}
   put "t/:topic_id/star" => "topics#star", constraints: {topic_id: /\d+/}
diff --git a/lib/email/message_builder.rb b/lib/email/message_builder.rb
index 5e1428d..bacc5f1 100644
--- a/lib/email/message_builder.rb
+++ b/lib/email/message_builder.rb
@@ -21,20 +21,21 @@ module Email
       @to = to
       @opts = opts || {}
 
-      @template_args = {site_name: SiteSetting.email_prefix.presence || SiteSetting.title,
-                        base_url: Discourse.base_url,
-                        user_preferences_url: "#{Discourse.base_url}/my/preferences" }.merge!(@opts)
+      @template_args = {
+        site_name: SiteSetting.email_prefix.presence || SiteSetting.title,
+        base_url: Discourse.base_url,
+        user_preferences_url: "#{Discourse.base_url}/my/preferences",
+      }.merge!(@opts)
 
       if @template_args[:url].present?
         if @opts[:include_respond_instructions] == false
           @template_args[:respond_instructions] = ''
         else
-          @template_args[:respond_instructions] =
-            if allow_reply_by_email?
-              I18n.t('user_notifications.reply_by_email', @template_args)
-            else
-              I18n.t('user_notifications.visit_link_to_respond', @template_args)
-            end
+          @template_args[:respond_instructions] = if allow_reply_by_email?
+            I18n.t('user_notifications.reply_by_email', @template_args)
+          else
+            I18n.t('user_notifications.visit_link_to_respond', @template_args)
+          end
         end
       end
     end
@@ -56,15 +57,15 @@ module Email
 
     def html_part
       return unless html_override = @opts[:html_override]
-      if @opts[:add_unsubscribe_link]
 
+      if @opts[:add_unsubscribe_link]
         if response_instructions = @template_args[:respond_instructions]
           respond_instructions = PrettyText.cook(response_instructions).html_safe
           html_override.gsub!("%{respond_instructions}", respond_instructions)
         end
 
         unsubscribe_link = PrettyText.cook(I18n.t('unsubscribe_link', template_args)).html_safe
-        html_override.gsub!("%{unsubscribe_link}",unsubscribe_link)
+        html_override.gsub!("%{unsubscribe_link}", unsubscribe_link)
       end
 
       styled = Email::Styles.new(html_override)
diff --git a/spec/components/email/message_builder_spec.rb b/spec/components/email/message_builder_spec.rb
index eb03bf5..7515dee 100644
--- a/spec/components/email/message_builder_spec.rb
+++ b/spec/components/email/message_builder_spec.rb
@@ -168,7 +168,8 @@ describe Email::MessageBuilder do
 
       let(:message_with_unsubscribe) { Email::MessageBuilder.new(to_address,
                                                                 body: 'hello world',
-                                                                add_unsubscribe_link: true) }
+                                                                add_unsubscribe_link: true,
+                                                                unsubscribe_url: "/t/1234/unsubscribe") }
 
       it "has an List-Unsubscribe header" do
         expect(message_with_unsubscribe.header_args['List-Unsubscribe']).to be_present
```

## Draft v2 from the Council Lead
# Product Brief

## Problem Statement & Impact
Users receiving Discourse email notifications for high-traffic topics lack a single-topic unsubscribe mechanism. Currently, users must visit global preferences (`/my/preferences`) or locate the topic in-browser while authenticated. This causes notification fatigue and email spam complaints.

## Solution & Scope
- **In Scope**:
  - Generation of stateless signed unsubscribe capability tokens in topic emails via `TopicUnsubscribeVerifier`.
  - Read-only GET confirmation page displaying the topic title and an unsubscribe confirmation form.
  - Login-free POST action setting `TopicUser.notification_levels[:muted]` via `TopicUser.change`.
  - Backward-compatible email templates that gracefully handle missing `unsubscribe_url`.
- **Explicitly Out of Scope**:
  - Modifying `DigestUnsubscribeKey` schema or cleanup jobs (per Ruling R2).
  - Global user preference or category notification changes.
  - Adding unrequested site settings or third-party telemetry exporters.

## User Journeys & Jobs-to-be-Done
- **JTBD**: When I receive notification emails for a topic I no longer follow, I want to click an unsubscribe link and confirm unsubscription without logging in, so that I stop receiving emails for that topic immediately and automated crawlers cannot mute it unintentionally.
- **User Journey**:
  1. User receives notification email with a per-topic unsubscribe link.
  2. User clicks link; browser sends HTTP GET to `/t/:topic_id/unsubscribe?token=...`.
  3. Server verifies token format (read-only) and renders a confirmation page with topic title and an "Unsubscribe" button.
  4. User clicks "Unsubscribe"; client issues HTTP POST with the signed token.
  5. Server validates token, updates topic level to `muted` via `TopicUser.change`, and displays confirmation.

## Success Metrics
- **North Star**: 100% success rate for valid, unauthenticated topic unsubscription POST requests.
- **Guardrail Metrics**:
  - Zero state mutations on HTTP GET/HEAD requests.
  - Zero unhandled `NoMethodError` or `I18n::MissingInterpolationArgument` exceptions.
  - Zero regressions in existing notification email generation.

## Risks & Mitigations
- **Crawler Auto-Muting**: Web prefetchers trigger GET requests automatically. *Mitigation*: Strictly enforce RFC 7231 §4.2.1; GET/HEAD are read-only; mutation requires POST.
- **Authentication Barrier in Mail Clients**: Embedded webviews lack active login sessions. *Mitigation*: Authorize unsubscription via stateless cryptographic tokens (`ActiveSupport::MessageVerifier`).
- **CSRF Failure on Logged-Out POST**: Rails `protect_from_forgery` rejects unauthenticated POSTs. *Mitigation*: Exempt the action from session CSRF verification only after verifying the signed token.
- **Mailer Interpolation Failure**: Callers omitting `unsubscribe_url` crash `I18n.t`. *Mitigation*: Conditionally append the topic unsubscribe text only when `unsubscribe_url` is present.

## Key Assumptions & Chief Architect Rulings
- **Ruling R1**: Unsubscribe authorizes via a server-signed capability token (`user_id`, `topic_id`, `"topic_unsubscribe"`, `exp`) with `TOPIC_UNSUBSCRIBE_TOKEN_TTL <= 90.days`. Login sessions are not required. Accepted POST sets `TopicUser.notification_levels[:muted]`. GET/HEAD write nothing. Expired or tampered tokens fail closed.
- **Ruling R2**: Add a dedicated `ActiveSupport::MessageVerifier`. `DigestUnsubscribeKey` and its table remain unchanged.

---

# PRD

## Verified Baseline
- **Commit**: `b59002bdb8e5c2c21c3608ab47d3d6d971ed1b8d`
- **Touched Files**: 18 files across backend controllers, models, mailers, Ember assets, and locales.
- **Framework & Dependencies**: Rails 4.1.10 (`Gemfile.lock:241`), Ember.js SPA, MessageBus.

## Functional Requirements
- **FR-1: Token Generation & Mailer Compatibility**:
  - The system MUST generate an unsubscribe URL containing a signed token: `TopicUnsubscribeVerifier.generate(user.id, post.topic_id, expires_at: TOPIC_UNSUBSCRIBE_TOKEN_TTL)`.
  - `TOPIC_UNSUBSCRIBE_TOKEN_TTL` MUST be a named constant set to at most 90 days (`lib/topic_unsubscribe_token.rb`).
  - When `unsubscribe_url` is provided, `Email::MessageBuilder` MUST include the topic unsubscribe line in both text and HTML parts (`lib/email/message_builder.rb:67,82`).
  - When `unsubscribe_url` is nil or absent, `Email::MessageBuilder` MUST omit the topic unsubscribe sentence and MUST NOT raise `I18n::MissingInterpolationArgument`.
- **FR-2: Safe GET Confirmation Endpoint**:
  - `GET /t/:topic_id/unsubscribe` and `GET /t/:slug/:topic_id/unsubscribe` MUST be safe and idempotent (RFC 7231 §4.2.1).
  - GET and HEAD requests MUST NOT modify `TopicUser.notification_level` or any database record.
  - GET requests with a valid token MUST render a confirmation page containing an HTML form that submits via POST with the signed token.
- **FR-3: Unauthenticated POST Execution & Idempotency**:
  - `POST /t/:topic_id/unsubscribe` MUST authorize solely via the signed capability token and MUST NOT require an active session (`skip_before_filter :ensure_logged_in`).
  - The action MUST skip `verify_authenticity_token` only when authorized by a valid signed token.
  - Given a valid, non-expired token:
    1. The controller MUST update the topic notification level to `TopicUser.notification_levels[:muted]` via `TopicUser.change(user_id, topic_id, notification_level: TopicUser.notification_levels[:muted])`.
    2. If no `TopicUser` record exists, `TopicUser.change` MUST create it at `muted` without raising `NoMethodError`.
    3. `MessageBus.publish` MUST be invoked with the level change.
    4. A repeated POST with the same valid token MUST succeed and maintain `muted` (idempotent).
  - Given an altered, missing, or expired token, the request MUST fail closed with HTTP 403 and perform zero database writes.
- **FR-4: Client Security & Correctness**:
  - Topic title on the unsubscribe landing page MUST render safely as text without double-escaping already-escaped HTML from `Topic#fancy_title`.
  - Ember controller property typo `stopNotificiationsText` in `app/assets/javascripts/discourse/controllers/topic-unsubscribe.js.es6:5` MUST be renamed to `stopNotificationsText`.
  - Ember template `unsubscribe.hbs` MUST include a form/button triggering the unauthenticated POST.

## Non-Functional Requirements
- **Security**: Cryptographic signing via `ActiveSupport::MessageVerifier` using `Rails.application.config.secret_key_base`. Token payload explicitly scopes action (`topic_unsubscribe`), user, topic, and expiration. Safe GET prevents crawler tampering.
- **Reliability**: Zero `NoMethodError` exceptions on missing `TopicUser` records. Zero `I18n::MissingInterpolationArgument` exceptions.
- **Performance**: Stateless signature verification avoids database lookups for invalid tokens.
- **Maintainability**: Token verification and payload extraction isolated in `lib/topic_unsubscribe_token.rb` (<100 lines).

## Invariants & Architecture Compliance
- State changes MUST flow through the domain API `TopicUser.change` (`app/models/topic_user.rb:113`) to guarantee cache invalidation and MessageBus publishing. Raw `tu.save!` is prohibited.
- `DigestUnsubscribeKey` model and schema remain untouched (Ruling R2).

## Engineering Standards Compliance
- **S-00 Manifest**: Followed; applicable standards identified.
- **S-01 Architecture §2.2 & §2.3**: Unsubscribe logic uses public domain method `TopicUser.change`.
- **S-02 Coding Practices §1.1 (SRP)**: Revert unrelated formatting churn in `topic_user.rb:7-12` and `topic-from-params.js.es6:2-45`, and restore `post_number` constraint in `config/routes.rb:439`.
- **S-02 Coding Practices §2 (Functional Core / Imperative Shell)**: Token signing and verification logic isolated into pure functions in `lib/topic_unsubscribe_token.rb`.
- **S-02 Coding Practices §3 (File Size Limits)**: Touched files `topics_controller.rb` (544 lines), `topic.rb` (1045 lines), `topic_user.rb` (355 lines), and `user_notifications.rb` (316 lines) exceed 250 lines. New token logic lives in `lib/topic_unsubscribe_token.rb` (<100 lines) to avoid expanding legacy files. Existing files are not split (proportionality).
- **S-02 Coding Practices §5 (Error Handling)**: Fails closed on invalid or expired tokens with HTTP 403.
- **S-02 Coding Practices §6 (Testing Expectations)**: All requirements covered by automated RSpec tests.
- **S-03 Documentation §1**: Specification strictly adheres to focused, non-monolithic documentation limits.

## Standards & Compliance
- **RFC 7231 §4.2.1**: GET and HEAD methods are strictly read-only.
- **OWASP Top 10 (CSRF & Access Control)**: Mutation requires POST; authorization is cryptographically bound to action, user, topic, and expiration.

## Test Plan
- **Backend Controller Specs** (to be written in `spec/controllers/topics_controller_spec.rb`):
  1. `test_get_unsubscribe_does_not_mutate_state`: Verifies GET renders confirmation and leaves `TopicUser.notification_level` unchanged.
  2. `test_logged_out_post_with_valid_token_mutes_topic`: Verifies unauthenticated POST with valid token sets `notification_level` to `muted` (0) and publishes to MessageBus.
  3. `test_repeated_post_is_idempotent`: Verifies second POST with same token returns 200 and leaves level at `muted`.
  4. `test_post_creates_missing_topic_user`: Verifies POST when no `TopicUser` exists creates record with `muted` level without error.
  5. `test_post_with_expired_or_invalid_token_fails_closed`: Verifies POST with expired (>90 days) or tampered token returns 403 and does not alter database.
- **Mailer & MessageBuilder Specs** (to be written in `spec/components/email/message_builder_spec.rb`):
  1. `test_builder_omits_topic_unsubscribe_sentence_when_url_missing`: Verifies no missing interpolation error and per-topic copy is omitted when `unsubscribe_url` is absent.
  2. `test_builder_includes_topic_unsubscribe_in_both_parts`: Verifies signed URL appears in both text and HTML parts when provided.
- **Title Escaping Spec** (in `spec/models/topic_spec.rb`):
  1. `test_fancy_title_escapes_script_tags`: Verifies topic titled `<script>x</script>` renders escaped entities.

## Traceability
- FR-1 → `spec/components/email/message_builder_spec.rb:test_builder_omits_topic_unsubscribe_sentence_when_url_missing` and `test_builder_includes_topic_unsubscribe_in_both_parts`
- FR-2 → `spec/controllers/topics_controller_spec.rb:test_get_unsubscribe_does_not_mutate_state`
- FR-3 (cases 1-3) → `spec/controllers/topics_controller_spec.rb:test_logged_out_post_with_valid_token_mutes_topic`, `test_repeated_post_is_idempotent`, `test_post_creates_missing_topic_user`
- FR-3 (cases 4-5) → `spec/controllers/topics_controller_spec.rb:test_post_with_expired_or_invalid_token_fails_closed`
- FR-4 → `spec/models/topic_spec.rb:test_fancy_title_escapes_script_tags`

## Observability & Operability
- Rails controller logs event `topic_unsubscribe` with status (`success`, `invalid_token`, `expired_token`).
- Standard Rails 5xx exception monitoring alerts on unexpected controller errors.

## Rollout, Flagging & Rollback
- Rollout: Standard deployment; no database migrations or schema alterations required.
- Rollback: Revert git commit cleanly. Existing `DigestUnsubscribeKey` records remain unaffected.

## Dependencies & Supply Chain
- `N/A: No new external gems required. Uses built-in ActiveSupport::MessageVerifier.`

## Unverified Claims
- `N/A: No external behaviors or out-of-repo guarantees assumed.`

---

# Executive Summary

### Plain-Language Summary
This feature introduces a per-topic unsubscribe link in notification emails. When clicked, users are presented with a confirmation page where they can mute notifications for that topic with a single click, without needing to log in. State mutations are restricted to HTTP POST requests authorized by cryptographic tokens to prevent automated email security scanners from altering user settings.

### Chief Engineer Audit & Objections
The original PR diff is critically defective and cannot ship as written:
1. **Application Crash (`topics_controller.rb:105,107`)**: Calling `.notification_level` on `nil` raises `NoMethodError` whenever a recipient has no prior `TopicUser` record.
2. **State Mutation on GET (`routes.rb:440-441`, `topics_controller.rb:113`)**: Action mutates preferences on HTTP GET, causing mail prefetch crawlers to involuntarily unsubscribe users.
3. **Flawed Notification Level Logic (`topics_controller.rb:107-111`)**: Toggles watching/tracking to `regular` (level 1), meaning users still receive reply notifications.
4. **Login Barrier (`topics_controller.rb:28`)**: Adds `:unsubscribe` to `ensure_logged_in`, breaking mobile email client webviews lacking cookies.
5. **Mailer Crash (`message_builder.rb:67`, `server.en.yml:1855`)**: Requires `%{unsubscribe_url}`, causing `I18n::MissingInterpolationArgument` on emails lacking the key.
6. **Ember SPA Disconnect (`topic-unsubscribe.js.es6:6`)**: In-app transitions call `PostStream.loadTopicView`, completely bypassing the unsubscription endpoint.
7. **Zero Test Coverage**: No controller, route, or client regression tests were provided.

### Chief Architect Ruling & Recommendation
**VERDICT: REJECT CURRENT DIFF / APPROVE REVISED SPECIFICATION (R1 & R2).**
The PR must not ship in its current state. The implementation must be rewritten to conform to this PRD:
1. Authorize via a dedicated `ActiveSupport::MessageVerifier` (`lib/topic_unsubscribe_token.rb`) binding user ID, topic ID, `"topic_unsubscribe"`, and `TOPIC_UNSUBSCRIBE_TOKEN_TTL <= 90.days`.
2. Restrict all state mutations exclusively to unauthenticated POST requests; keep GET and HEAD strictly read-only (RFC 7231 §4.2.1).
3. Update notification levels strictly to `TopicUser.notification_levels[:muted]` via `TopicUser.change`.
4. Ensure `Email::MessageBuilder` handles missing `unsubscribe_url` gracefully without raising interpolation exceptions.
5. Provide comprehensive automated specs in `spec/controllers/topics_controller_spec.rb` and `spec/components/email/message_builder_spec.rb` proving all R1 acceptance cases before merging.


## The Lead's Response to Your Previous Objections
# Response to Objections

- **Objection 1 (R1 Contradiction & Token TTL)**: Adopted per Ruling 1. FR-2 and FR-3 are rewritten to R1's four acceptance cases: logged-out valid POST writes `muted`; repeated POST succeeds idempotently; GET and HEAD write nothing and render confirmation; missing, altered, or expired token fails closed with zero writes. Constant `TOPIC_UNSUBSCRIBE_TOKEN_TTL = 90.days` is added. Assumption 1 is updated with Rulings R1 and R2.
- **Objection 2 (DigestUnsubscribeKey Reuse vs Dedicated Verifier)**: Adopted per Ruling 2. Ruling R2 confirms `DigestUnsubscribeKey` is a database-backed, user-only key without topic, action, or expiry claims. It must remain untouched without schema migrations. Unsubscribe capability is authorized via a dedicated `ActiveSupport::MessageVerifier` signing `[user_id, topic_id, "topic_unsubscribe", expires_at]`.
- **Objection 3 (File-Size Claim & Pure Helper Extraction)**: Adopted per Ruling 3. False claim corrected: legacy files exceed 250 lines (`topics_controller.rb`: 544, `topic.rb`: 1045, `topic_user.rb`: 355, `user_notifications.rb`: 316) without justification comments. Per 02 Coding Practices §2 and §3, token logic and state resolution are placed in a new pure functional class (`lib/topic_unsubscribe_token.rb`, <100 lines) with unit tests to prevent legacy file bloat.
- **Objection 4 (fancy_title Escaping & XSS)**: Adopted per Ruling 4. Acknowledged that `Topic#fancy_title` (`topic.rb:264`) already HTML-escapes via `ERB::Util.html_escape`. Triple staches `{{{stopNotificationsText}}}` are retained to prevent double-escaping entities. FR-4 is updated to require a test verifying a topic titled `<script>x</script>` renders safely as text. Typo `stopNotificiationsText` is renamed to `stopNotificationsText`.
- **Objection 5 (Mailer Backward Compatibility)**: Adopted per Ruling 5. Rewrote FR-1 and `MessageBuilder` requirements: when `unsubscribe_url` is absent, the per-topic sentence is omitted, preventing `I18n::MissingInterpolationArgument` in i18n 0.7.0. When present, the link carries the signed token. Added test requirements verifying text and HTML parts with and without `unsubscribe_url`.
- **Objection 6 (Invented Scope & Telemetry Removal)**: Adopted per Ruling 6. Removed all fabricated scope: site setting `enable_per_topic_unsubscribe`, Prometheus metrics, 40% spam-flag target, P95 < 50ms at 50 req/s, >100 msgs/s throughput guardrail, WCAG 2.2 gate, and prefetch telemetry. Metrics and observability are scoped strictly to existing Rails logging and standard test suites.
- **Objection 7 (Traceability Paths & Assertions)**: Adopted per Ruling 7. Fixed traceability mappings to explicitly identify tests to be written in existing suites (`spec/controllers/topics_controller_spec.rb`, `spec/components/email/message_builder_spec.rb`), mapping each FR to a concrete assertion.
- **Objection 8 (POST Path, Confirmation Form & CSRF)**: Adopted per Ruling 8. GET renders an unauthenticated confirmation page with a form that submits via POST carrying the signed token. The POST action verifies the token, skips `verify_authenticity_token` exclusively for this token-authorized action, and mutates state strictly through `TopicUser.change` so `MessageBus.publish` executes.

## Binding Chief Architect Rulings on Round 1
STANDS: the Lead must adopt the objection. OVERRULED: the Chief Engineer must withdraw it. MEASURE: the stated measurement must be performed and its result recorded.
RULING 1: STANDS — Binding R1 requires a login-free POST that sets `TopicUser.notification_levels[:muted]` on every accept, with GET and HEAD leaving that level unchanged. Rewrite FR-2 and FR-3 to R1's cases (logged-out valid POST writes muted, a second POST still succeeds, GET and HEAD write nothing, a missing, altered, or expired token writes nothing) and name `TOPIC_UNSUBSCRIBE_TOKEN_TTL` at at most 90 days (RFC 7231 §4.2.1, Outcome-Wrapped Guards, 02 Coding Practices §4.2).
RULING 2: STANDS — `DigestUnsubscribeKey` is a stored user-only random key, so it cannot carry userid, topicid, action, and exp, and binding R2 leaves that model and its table unchanged (least privilege, Single Source of Truth). The PRD must add one `ActiveSupport::MessageVerifier` whose payload is userid, topicid, action "topicunsubscribe", and exp.
RULING 3: STANDS — The under-250 claim is false: the diff's line numbers place `topics_controller.rb` past 497, `topic.rb` past 716, and `user_notifications.rb` past 307, with no justification comment (02 Coding Practices §3). Token verification and the muted-level decision must live in a new pure function with unit tests so those files do not grow (02 Coding Practices §2); this change does not split the existing files (proportionality).
RULING 4: STANDS — FR-4 must require that a topic titled `<script>x</script>` renders as text on the unsubscribe page, proved by a test, because a `{{title}}` binding double-escapes an already-escaped `fancy_title` (OWASP injection, ISO/IEC/IEEE 29148). Keep the `stopNotificiationsText` rename.
RULING 5: STANDS — `unsubscribe_link` now requires `%{unsubscribe_url}`, and the spec edit that always passes that key hides every `add_unsubscribe_link: true` caller that omits it (02 Coding Practices §6, Open/Closed). FR-1 must put the R1 token on a GET confirmation URL, omit the per-topic sentence when `unsubscribe_url` is absent, and pin both with text-part and HTML-part specs.
RULING 6: STANDS — The site setting, Prometheus metric, 40% spam-flag goal, P95 and throughput numbers, WCAG 2.2 gate, and prefetch telemetry appear nowhere in the diff and name no measurement this repository can run (task scope limit, proportionality). Remove them from the brief and the PRD.
RULING 7: STANDS — Traceability must map each FR to an assertion that proves it; the cited `user_notifications_spec.rb:266` check only sees `add_unsubscribe_link`, and the other three paths are tests still to be written (02 Coding Practices §6, ISO/IEC/IEEE 29148). Place the R1 cases in `spec/controllers` or `spec/integration`, the suites this Rails 4.1 app already loads.
RULING 8: STANDS — R1 makes POST the only write and GET a confirmation, while `unsubscribe.hbs` has no POST form and `tu.save!` skips the MessageBus publish inside `TopicUser.change` (Single Source of Truth, Verifiable Telemetry). The confirmation form must POST the signed token with no session cookie, set muted only through `TopicUser.change`, and skip `verify_authenticity_token` for this action only after the verifier fails closed, proved by that logged-out request spec (OWASP CSRF, R1, least privilege).
SUMMARY: The PRD must follow R1 and R2: a new MessageVerifier, a login-free idempotent POST that only mutes through TopicUser.change, a GET/HEAD confirmation that does not write, backward-compatible email copy, real specs, and no invented scope.

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by lead_pm, draft v1): Must per-topic unsubscribe use an unauthenticated, single-use signed cryptographic token (similar to DigestUnsubscribeKey in EmailController) to allow email clients to unsubscribe without requiring a login session, and must topic notification state changes be restricted exclusively to HTTP POST/PUT requests to prevent automated email prefetchers from modifying user preferences?
  RULING: Per-topic unsubscribe MUST authorize with a server-signed capability token binding userid, topicid, the unsubscribe action, and an exp claim, and MUST apply that action with no login session; TOPICUNSUBSCRIBETOKENTTL MUST be a named constant of at most 90 days, the token MUST stay valid for repeated use until exp, and every accepted POST MUST set TopicUser.notificationlevel to TopicUser.notificationlevels[:muted] and return success. GET and HEAD MUST leave notificationlevel unchanged and MAY render only a confirmation; POST is the only method that may write; a missing, altered, or expired token MUST fail closed with no write, proved by a request spec (logged-out valid POST writes muted, a second POST stays successful, GET writes nothing, expired token writes nothing). Reuse the verifier printed by rg -n "DigestUnsubscribeKey" app lib when that command matches; when it prints nothing, add one MessageVerifier for this action. — RFC 7231 §4.2.1 and least privilege: a mail client has no session, so the signature is the authorization, and a reusable expiring token stays idempotent when a prefetcher or a retry submits the POST twice (Outcome-Wrapped Guards, reversibility).
- R2 (asked by chief_engineer, round 1): rg matches DigestUnsubscribeKey, but it is a user-only random DB key with no topic, action or exp binding. Should per-topic unsubscribe (a) add a new MessageVerifier for this action, or (b) extend DigestUnsubscribeKey with topicid and expiresat columns? Option (b) is a schema change that needs expand-contract.
  RULING: Per-topic unsubscribe MUST add one ActiveSupport::MessageVerifier whose signed payload is userid, topicid, action "topicunsubscribe", and exp, with TOPICUNSUBSCRIBETOKENTTL a named constant of at most 90 days; DigestUnsubscribeKey and its table MUST stay unchanged, proved by git diff main listing no migration or model edit for that key and by the R1 request spec (logged-out valid POST sets notificationlevel to muted, a second POST stays successful, GET and HEAD write nothing, and a missing, altered, or expired token writes nothing). — DigestUnsubscribeKey is a user-only stored random key, so giving it topic and expiry is a schema change on a different capability and still is not a signature; a dedicated verifier is the stateless capability R1 requires and leaves digest unsubscribe reversible (least privilege, Single Source of Truth, simplicity).

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.GAZYKm/h/projects/app-002e681b/review-worktrees/1794769505445-36281) is a clean, read-only checkout at commit b59002bdb8e5c2c21c3608ab47d3d6d971ed1b8d. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
Quick profile: raise only objections that would change what gets built or how it is tested. Style preferences and optional improvements are not objections; mention them after the numbered list as notes.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.