# Council Round 1 of at most 2 — Session 20261115023605-review-pr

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

## Draft v1 from the Council Lead
# Product Brief

## Executive Summary
This change introduces per-topic email unsubscription so users receiving topic notification emails can stop notifications for a specific topic without disabling all emails in user preferences. While the product intent is sound, **the change must not ship as-is**: it introduces an unhandled `NoMethodError` (HTTP 500) when no `TopicUser` row exists, mutates notification state non-idempotently on HTTP `GET`, bypasses `TopicUser.change` (breaking `notifications_reason_id` auto-track protection and `MessageBus` publication), sets an invalid `regular` notification level on Private Messages, breaks `Email::MessageBuilder` callers that omit `unsubscribe_url`, and ships with zero automated tests for the new controller action, model helper, mailer option, or Ember route.

## Problem Statement & Impact
Previously, notification emails only linked to global user preferences (`%{user_preferences_url}`, `config/locales/server.en.yml:1852`), forcing recipients to either mute all emails or manually navigate to the topic and locate the notification dropdown. However, the proposed implementation introduces severe regressions:
- **HTTP 500 on missing `TopicUser`**: `TopicsController#unsubscribe` calls `TopicUser.find_by(user_id: current_user.id, topic_id: params[:topic_id])` and immediately dereferences `tu.notification_level` (`app/controllers/topics_controller.rb:105-107`), raising `NoMethodError` whenever the user has no `topic_users` row.
- **Non-idempotent `GET` state mutation**: `GET /t/:slug/:topic_id/unsubscribe` (`config/routes.rb:440-441`) mutates state on `GET`. Because `tu.notification_level > TopicUser.notification_levels[:regular]` downgrades to `:regular` and `else` downgrades to `:muted` (`app/controllers/topics_controller.rb:107-111`), a page reload, browser prefetch, or email link scanner downgrades a watching/tracking user twice (all the way to `:muted`).
- **Bypassed domain invariants**: Direct `tu.save!` (`app/controllers/topics_controller.rb:113`) bypasses `TopicUser.change` (`app/models/topic_user.rb:77-115`), leaving `notifications_changed_at` and `notifications_reason_id` unset (allowing `TopicUser.update_last_read` at `app/models/topic_user.rb:161-164` to re-enable `:tracking`) and skipping `MessageBus` publication.
- **Invalid Private Message state**: Private messages hide `:regular` in the UI (`app/assets/javascripts/discourse/components/notifications-button.js.es6:29`), yet `unsubscribe` assigns `:regular` to PMs (`app/controllers/topics_controller.rb:108`).
- **Broken `MessageBuilder` contract**: Adding mandatory `%{unsubscribe_url}` interpolation to `en.unsubscribe_link` (`config/locales/server.en.yml:1855`) causes `Email::MessageBuilder` (`lib/email/message_builder.rb:67,90`) to raise `I18n::MissingInterpolationArgument` whenever `add_unsubscribe_link: true` is passed without `unsubscribe_url`.

## Solution & Scope
- **In Scope**:
  - Topic unsubscribe URL helper `Topic#unsubscribe_url` (`app/models/topic.rb:719-721`) and inclusion in notification emails (`app/mailers/user_notifications.rb:295`, `config/locales/server.en.yml:1852-1855`, `lib/email/message_builder.rb:67,90`).
  - Server-side `GET` routes `/t/:slug/:topic_id/unsubscribe` and `/t/:topic_id/unsubscribe` (`config/routes.rb:440-441`) and `TopicsController#unsubscribe` (`app/controllers/topics_controller.rb:98-116`, `497-501`).
  - Client-side Ember route, controller, view, template, and styles for `/t/:slug/:id/unsubscribe` (`app/assets/javascripts/discourse/routes/app-route-map.js.es6:13`, `routes/topic-unsubscribe.js.es6:1-23`, `controllers/topic-unsubscribe.js.es6:1-9`, `views/topic-unsubscribe.js.es6:1-3`, `templates/topic/unsubscribe.hbs:1-8`, `stylesheets/common/base/topic.scss:67-77`, `config/locales/client.en.yml:984-986`).
  - Conditional title rendering in `dropdown-button` (`app/assets/javascripts/discourse/components/dropdown-button.js.es6:27-30`).
- **Out of Scope**:
  - Unauthenticated token-based one-click email unsubscription (RFC 8058 `List-Unsubscribe-Post`); digest unsubscription uses `DigestUnsubscribeKey` (`app/mailers/user_notifications.rb:84`).

## User Journeys & Jobs-to-be-Done
- **JTBD**: When I receive a notification email for an active topic I no longer wish to follow, I want to click a topic-specific unsubscribe link so I stop receiving notifications for that topic while keeping my global email settings intact, and immediately adjust the topic's notification level if I change my mind.

## Success Metrics
- **Prioritization (WSJF)**: High user value + low effort once defects are fixed; high cost of delay due to users globally disabling emails to escape noisy threads.
- **North Star Metric**: Topic-level unsubscribe completion rate vs. global email disablement rate.
- **Guardrail Metrics**: `0` HTTP 500 errors on `/t/*/unsubscribe`; `0` `I18n::MissingInterpolationArgument` exceptions in `Email::MessageBuilder`.

## Risks & Mitigations
- **Link scanners / reloads mutating state on `GET`**: Mitigate by requiring explicit confirmation (`POST`/`PUT`) or making the `GET` transition idempotent and using `TopicUser.change`.
- **Unauthenticated email clicks**: `:unsubscribe` requires `ensure_logged_in` (`app/controllers/topics_controller.rb:28`), which on HTML `GET` redirects unauthenticated users to `/` (`app/controllers/application_controller.rb:103`) without unsubscribing them. Mitigate by redirecting unauthenticated users to login or supporting tokenized unsubscribe.

## Key Assumptions & Chief Architect Rulings
- No external upstream handling is assumed; all defects identified in this checkout must be resolved in-repo before shipping.

---

# PRD

## Verified Baseline
- **Commit**: `1e6cfc1fe33c7a8c3bb0bb91e1434cbdcdf242b5` (18 files modified).
- **Routes & Controller**: `config/routes.rb:439-442`, `app/controllers/topics_controller.rb:27-32, 98-116, 497-501`.
- **Models & Mailer**: `app/models/topic.rb:719-721`, `app/models/topic_user.rb:77-115`, `app/mailers/user_notifications.rb:292-296`, `lib/email/message_builder.rb:24-28, 61-69, 88-91`.
- **Client UI**: `app/assets/javascripts/discourse/routes/app-route-map.js.es6:13`, `routes/topic-unsubscribe.js.es6:1-23`, `controllers/topic-unsubscribe.js.es6:1-9`, `templates/topic/unsubscribe.hbs:1-8`, `components/dropdown-button.js.es6:27-30`.

## Functional Requirements
- **FR-1 (Safe TopicUser Update)**: `TopicsController#unsubscribe` (`app/controllers/topics_controller.rb:98-116`) MUST NOT raise `NoMethodError` when `TopicUser.find_by` returns `nil`, and MUST persist notification level changes via `TopicUser.change(current_user.id, @topic_view.topic.id, notification_level: target_level)` (`app/models/topic_user.rb:77-115`) so `notifications_changed_at`, `notifications_reason_id`, and `MessageBus` events are updated.
  - *Given* an authenticated user with no `TopicUser` row (or with `watching`/`tracking`/`regular`) for topic `T`, *When* `unsubscribe` is invoked for `T`, *Then* a `TopicUser` record is created or updated with `notifications_reason_id = TopicUser.notification_reasons[:user_changed]` and HTTP 200 (or 301 on slug mismatch) is returned without error.
- **FR-2 (Private Message Notification Level)**: For private message topics (`@topic_view.topic.private_message?`, `app/models/topic.rb:367-369`), `unsubscribe` MUST set `notification_level` to `TopicUser.notification_levels[:muted]` (or `:tracking`), never `:regular`, matching `notifications-button.js.es6:29`.
  - *Given* an authenticated user watching a private message topic, *When* `unsubscribe` is invoked, *Then* `notification_level` is set to a valid PM notification level (`:muted`), not `:regular`.
- **FR-3 (Optional `unsubscribe_url` in `Email::MessageBuilder`)**: `Email::MessageBuilder` (`lib/email/message_builder.rb:67,90`) and `config/locales/server.en.yml:1852-1855` MUST NOT raise `I18n::MissingInterpolationArgument` when `add_unsubscribe_link: true` is passed without `unsubscribe_url`.
  - *Given* `Email::MessageBuilder.new(to, body: 'hi', add_unsubscribe_link: true)` without `unsubscribe_url`, *When* `#body` or `#html_part` is called, *Then* it renders the preferences unsubscribe link without raising an exception.
  - *Given* `unsubscribe_url: post.topic.unsubscribe_url` (`app/mailers/user_notifications.rb:295`), *When* `#body` or `#html_part` is called, *Then* both `user_preferences_url` and `unsubscribe_url` are rendered.
- **FR-4 (Client Unsubscribe View & Dropdown)**: Navigating to `/t/:slug/:id/unsubscribe` MUST render the topic title and `topic-notifications-button` without empty `<h4 class='title'>` tags when `title` is blank (`app/assets/javascripts/discourse/components/dropdown-button.js.es6:27-30`), and changing the dropdown state MUST keep `notificationReasonText` hidden or accurately updated (`routes/topic-unsubscribe.js.es6:12-15`, `models/topic-details.js.es6:43-68`).
  - *Given* a `dropdown-button` with an empty `title`, *When* rendered, *Then* no `<h4 class='title'>` element is emitted.

## Non-Functional Requirements
- **Performance**: `TopicsController#unsubscribe` p95 latency MUST be $\le 150\text{ ms}$ and execute $\le 1$ write query via `TopicUser.change`.
- **Reliability**: `0` unhandled 5xx responses on missing `TopicUser` rows or repeated requests.
- **Security & Privacy**: `TopicView.new(params[:topic_id], current_user)` (`lib/topic_view.rb:35, 404-412`) MUST enforce `guardian.ensure_can_see!(@topic)` before any `TopicUser` mutation or redirect to prevent leaking private topic slugs via 301 redirects.
- **Accessibility & i18n**: All user-facing strings MUST use `I18n.t` keys (`config/locales/client.en.yml:984-986`, `config/locales/server.en.yml:1852-1855`); fix identifier typo `stopNotificiationsText` $\rightarrow$ `stopNotificationsText` (`controllers/topic-unsubscribe.js.es6:5`, `templates/topic/unsubscribe.hbs:3`).

## Invariants & Architecture Compliance
- `TopicView.new` enforces topic visibility before line 101 of `app/controllers/topics_controller.rb`, preserving `Guardian` access control invariants.
- All `TopicUser` notification mutations MUST flow through `TopicUser.change` (`app/models/topic_user.rb:77`) to preserve `MessageBus` and `notifications_reason_id` invariants.

## Engineering Standards Compliance
- **S-00 Manifest & S-01 Architecture (§1–§2)**: Follows Discourse's existing Rails MVC + Ember route/controller/template vertical slices (`topic-unsubscribe`).
- **S-02 Coding Practices (§1 SRP, §3 File-Size Limits, §4 Naming, §5 Error Handling, §6 Testing)**:
  - Violates **S-02 §4.1** with misspelled `stopNotificiationsText` (`controllers/topic-unsubscribe.js.es6:5`, `templates/topic/unsubscribe.hbs:3`).
  - Violates **S-02 §5** by failing to handle `nil` `TopicUser` (`app/controllers/topics_controller.rb:105-107`) and missing `:unsubscribe_url` interpolation (`lib/email/message_builder.rb:67,90`).
  - Violates **S-02 §6** by omitting unit/integration specs for `TopicsController#unsubscribe`, `Topic#unsubscribe_url`, `UserNotifications`, and `Email::MessageBuilder` topic unsubscribe output.
- **S-03 Documentation**: `N/A: No module READMEs exist in this legacy Rails/Ember tree.`

## Standards & Compliance
- **Security/CSRF**: State mutation on `GET /t/:slug/:topic_id/unsubscribe` (`config/routes.rb:440-441`) is vulnerable to cross-site `<img>`/prefetch triggering and non-idempotent double-downgrades.

## Unverified Claims
- None. No external services or upstream guarantees are claimed.

## Test Plan
1. **`spec/controllers/topics_controller_spec.rb` (`describe 'unsubscribe'`)** (Integration):
   - Requires login (`Discourse::NotLoggedIn`).
   - Returns 403/404 when user cannot see topic (`Guardian`).
   - Redirects (301) to `topic.unsubscribe_url` when slug is missing or mismatched.
   - Downgrades `watching`/`tracking` to `regular` (or `muted` for PMs), and `regular` to `muted`, setting `notifications_reason_id` to `user_changed`.
   - Succeeds when no prior `TopicUser` record exists (`tu == nil`), creating a `muted` `TopicUser` row instead of raising `NoMethodError`.
2. **`spec/components/email/message_builder_spec.rb`** (Unit):
   - Renders `unsubscribe_url` in body/HTML when provided, and does not raise `I18n::MissingInterpolationArgument` when `add_unsubscribe_link: true` is used without `unsubscribe_url`.
3. **`spec/mailers/user_notifications_spec.rb`** (Unit):
   - Verifies `expects_build_with(has_entry(:unsubscribe_url, post.topic.unsubscribe_url))`.

## Traceability
- **FR-1, FR-2** $\rightarrow$ `spec/controllers/topics_controller_spec.rb` (`describe 'unsubscribe'`)
- **FR-3** $\rightarrow$ `spec/components/email/message_builder_spec.rb`, `spec/mailers/user_notifications_spec.rb`
- **FR-4** $\rightarrow$ Ember component/route tests for `dropdown-button` and `topic-unsubscribe`

## Observability & Operability
- Covered by standard Rails controller action logging (`X-Discourse-Route: topics/unsubscribe`, `app/controllers/application_controller.rb:149`) and Logster exception reporting.

## Rollout, Flagging & Rollback
- **Rollback**: Revert commit `1e6cfc1fe33c7a8c3bb0bb91e1434cbdcdf242b5` cleanly (no database migrations are included).

## Dependencies & Supply Chain
`N/A: No new gems or JavaScript dependencies are introduced.`

---

# Executive Summary
This PR adds a per-topic unsubscribe link to notification emails and a landing route (`/t/:slug/:id/unsubscribe`) that lowers the user's notification level for that topic and renders a notification state dropdown. **It must not ship as-is** due to five defects: (1) `TopicsController#unsubscribe` crashes with `NoMethodError` on `nil` when no `TopicUser` row exists (`app/controllers/topics_controller.rb:105-107`); (2) it bypasses `TopicUser.change` (`app/controllers/topics_controller.rb:113`), failing to set `notifications_reason_id` or publish to `MessageBus`; (3) it sets an invalid `:regular` state on Private Messages (`app/controllers/topics_controller.rb:108`); (4) `Email::MessageBuilder` raises `I18n::MissingInterpolationArgument` whenever `add_unsubscribe_link: true` is passed without `unsubscribe_url` (`lib/email/message_builder.rb:67,90`, `config/locales/server.en.yml:1855`); and (5) it ships with zero tests for the new behavior.


## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.G2oAIW/h/projects/app-5f93ae66/review-worktrees/1794710165898-70013) is a clean, read-only checkout at commit 1e6cfc1fe33c7a8c3bb0bb91e1434cbdcdf242b5. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
Quick profile: raise only objections that would change what gets built or how it is tested. Style preferences and optional improvements are not objections; mention them after the numbered list as notes.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.